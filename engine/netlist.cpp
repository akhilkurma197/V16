#include "netlist.hpp"
#include <algorithm>
#include <stdexcept>

namespace v16 {

Circuit::Circuit(std::string n, std::string t) : name(std::move(n)), title(std::move(t)) {
    groups.push_back({name, title, -1});
}

// ------------------------------------------------------------ construction

int Circuit::gate(Gate type, int a, int b, std::string label) {
    const int node = int(cells.size());
    if (!feedback && fan_in(type) && (a < 0 || a >= node || b < 0 || b >= node))
        throw std::logic_error(name + ": gate input is not an earlier node");
    cells.push_back({type, a, b});
    labels.push_back(std::move(label));
    group_of.push_back(group_);
    return node;
}

Bus Circuit::input(const std::string& port, int width) {
    Bus nodes;
    for (int i = 0; i < width; i++)
        nodes.push_back(gate(Gate::Input, 0, 0, width == 1 ? port : port + std::to_string(i)));
    in.push_back({port, nodes, {}});
    return nodes;
}

void Circuit::output(const std::string& port, const Bus& nodes, std::vector<std::string> equations) {
    out.push_back({port, nodes, std::move(equations)});
}

int Circuit::zero() { return zero_ >= 0 ? zero_ : zero_ = gate(Gate::Zero, 0, 0, "0"); }
int Circuit::one() { return one_ >= 0 ? one_ : one_ = gate(Gate::One, 0, 0, "1"); }

int Circuit::tree(Gate type, Bus nodes, std::string label) {
    if (nodes.empty()) return type == Gate::And ? one() : zero();
    while (nodes.size() > 1) {
        Bus next;
        for (size_t i = 0; i + 1 < nodes.size(); i += 2)
            next.push_back(gate(type, nodes[i], nodes[i + 1], nodes.size() == 2 ? label : ""));
        if (nodes.size() % 2) next.push_back(nodes.back());
        nodes = next;
    }
    return nodes[0];
}

Bus Circuit::decoder(const Bus& select, const std::string& label) {
    Bus inverted, out;
    for (int s : select) inverted.push_back(Not(s, "¬" + labels[s]));
    for (int code = 0; code < 1 << select.size(); code++) {
        Bus terms;
        for (size_t i = 0; i < select.size(); i++) terms.push_back(code >> i & 1 ? select[i] : inverted[i]);
        out.push_back(tree(Gate::And, terms, label + std::to_string(code)));
    }
    return out;
}

// AND-OR selector: exactly one of `one_hot` should be 1.
Bus Circuit::select(const Bus& one_hot, const std::vector<Bus>& choices, const std::string& label) {
    Bus result;
    for (size_t bit = 0; bit < choices[0].size(); bit++) {
        const std::string n = std::to_string(bit);
        open("bit" + n, label + " bit " + n);
        Bus terms;
        for (size_t c = 0; c < choices.size(); c++) terms.push_back(And(choices[c][bit], one_hot[c]));
        result.push_back(tree(Gate::Or, terms, label + n));
        close();
    }
    return result;
}

Bus Circuit::mux2(int s, const Bus& when0, const Bus& when1, const std::string& label) {
    const int ns = Not(s, "¬" + labels[s]);
    Bus result;
    for (size_t i = 0; i < when0.size(); i++)
        result.push_back(Or(And(when0[i], ns), And(when1[i], s), label + std::to_string(i)));
    return result;
}

void Circuit::open(const std::string& n, const std::string& t) {
    groups.push_back({n, t, group_});
    group_ = int(groups.size()) - 1;
}

void Circuit::close() { group_ = groups[group_].parent; }

// ------------------------------------------------------------ evaluation

void Circuit::set(Values& v, int port, u64 value) const {
    const Bus& nodes = in[port].nodes;
    for (size_t i = 0; i < nodes.size(); i++) v[nodes[i]] = value >> i & 1 ? ALL : 0;
}

u64 Circuit::get(const Values& v, int port, int lane) const {
    const Bus& nodes = out[port].nodes;
    u64 value = 0;
    for (size_t i = 0; i < nodes.size(); i++) value |= (v[nodes[i]] >> lane & 1) << i;
    return value;
}

void Circuit::evaluate(Values& v) const {
    const Cell* c = cells.data();
    u64* w = v.data();
    for (size_t i = 0, n = cells.size(); i < n; i++)
        if (c[i].type != Gate::Input) w[i] = apply(c[i].type, w[c[i].a], w[c[i].b]);
}

void Circuit::evaluate(Values& v, const std::vector<Stuck>& faults) const {
    if (faults.empty()) return evaluate(v);
    size_t from = 0;
    auto run = [&](size_t to) {
        for (; from < to; from++)
            if (cells[from].type != Gate::Input) v[from] = apply(cells[from].type, v[cells[from].a], v[cells[from].b]);
    };
    std::vector<Stuck> sorted = faults;
    std::sort(sorted.begin(), sorted.end(), [](const Stuck& x, const Stuck& y) { return x.node < y.node; });
    for (const Stuck& f : sorted) {
        run(size_t(f.node) + 1);
        v[f.node] = f.value ? ALL : 0;
    }
    run(cells.size());
}

bool Circuit::settle(Values& v, const std::vector<u64>& inputs, std::vector<Change>& changes,
                     const std::vector<Stuck>& faults, int limit) const {
    auto record = [&](Values& to, int node, u64 value, int time) {
        if ((to[node] ^ value) & 1) changes.push_back({time, node, bool(value & 1)});
        to[node] = value;
    };
    auto pinned = [&](int node, u64 value) {
        for (const Stuck& f : faults) if (f.node == node) return f.value ? ALL : u64(0);
        return value;
    };
    for (size_t p = 0; p < in.size(); p++)
        for (size_t i = 0; i < in[p].nodes.size(); i++)
            record(v, in[p].nodes[i], pinned(in[p].nodes[i], inputs[p] >> i & 1 ? ALL : 0), 0);
    Values next = v;
    for (int time = 1; time <= limit; time++) {
        bool active = false;
        for (size_t i = 0; i < cells.size(); i++) {
            if (cells[i].type == Gate::Input) continue;
            const u64 value = pinned(int(i), apply(cells[i].type, v[cells[i].a], v[cells[i].b]));
            if (value != v[i]) { record(next, int(i), value, time); active = true; }
        }
        if (!active) return true;
        v = next;
    }
    return false;
}

// ------------------------------------------------------------ facts

int Circuit::gate_count() const {
    return int(std::count_if(cells.begin(), cells.end(), [](const Cell& c) { return fan_in(c.type) > 0; }));
}

std::vector<int> Circuit::depths() const {
    std::vector<int> d(cells.size());
    if (feedback) return d;
    for (size_t i = 0; i < cells.size(); i++)
        if (fan_in(cells[i].type)) d[i] = 1 + std::max(d[cells[i].a], d[cells[i].b]);
    return d;
}

std::string quote(const std::string& text) {
    std::string out = "\"";
    for (char c : text) {
        if (c == '"' || c == '\\') out += '\\';
        out += c;
    }
    return out + '"';
}

template <class T, class F>
static std::string list(const std::vector<T>& items, F write) {
    std::string out = "[";
    for (size_t i = 0; i < items.size(); i++) out += (i ? "," : "") + write(items[i]);
    return out + "]";
}

std::string Circuit::json() const {
    static const char* TYPES[] = {"IN", "0", "1", "BUF", "NOT", "AND", "OR", "XOR", "NAND", "NOR", "XNOR"};
    auto number = [](int n) { return std::to_string(n); };
    auto port = [&](const Port& p) {
        return "{\"name\":" + quote(p.name) + ",\"nodes\":" + list(p.nodes, number) +
               ",\"equations\":" + list(p.equations, quote) + "}";
    };
    std::string nodes = "[";
    const std::vector<int> depth = depths();
    for (size_t i = 0; i < cells.size(); i++) {
        const Cell& c = cells[i];
        nodes += (i ? ",[" : "[") + quote(TYPES[int(c.type)]) + "," + number(fan_in(c.type) ? c.a : -1) + "," +
                 number(fan_in(c.type) == 2 ? c.b : -1) + "," + number(group_of[i]) + "," + quote(labels[i]) + "," +
                 number(depth[i]) + "]";
    }
    return "{\"name\":" + quote(name) + ",\"title\":" + quote(title) + ",\"gates\":" + number(gate_count()) +
           ",\"feedback\":" + (feedback ? "true" : "false") + ",\"in\":" + list(in, port) + ",\"out\":" + list(out, port) +
           ",\"groups\":" + list(groups, [&](const Group& g) {
               return "{\"name\":" + quote(g.name) + ",\"title\":" + quote(g.title) + ",\"parent\":" + number(g.parent) + "}";
           }) + ",\"terms\":" + list(terms, [](const std::pair<std::string, std::string>& t) {
               return "[" + quote(t.first) + "," + quote(t.second) + "]";
           }) + ",\"nodes\":" + nodes + "]}";
}

}  // namespace v16
