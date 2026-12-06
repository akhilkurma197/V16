#include "circuits.hpp"
#include "bank.hpp"

namespace v16 {

static std::string n(int i) { return std::to_string(i); }

// ------------------------------------------------------------ adders

struct SumCarry { int sum, carry; };

static SumCarry full_adder(Circuit& c, int a, int b, int cin, const std::string& i) {
    const int p = c.Xor(a, b, "P" + i);                // propagate
    const int s = c.Xor(p, cin, "S" + i);
    const int g = c.And(a, b, "G" + i);                // generate
    const int t = c.And(p, cin, "T" + i);
    return {s, c.Or(g, t, "C" + (i.empty() ? "out" : n(std::stoi(i) + 1)))};
}

// The same, with the gates of a circuit from outside. `node` holds its inputs.
static SumCarry custom_adder(Circuit& c, const AdderCell& cell, std::vector<int> node, const std::string& sum, const std::string& carry) {
    const int inputs = int(node.size());
    for (int g = 0; g < int(cell.gates.size()); g++) {
        const Cell& gate = cell.gates[g];
        node.push_back(c.gate(gate.type, node[gate.a], node[gate.b], inputs + g == cell.sum ? sum : inputs + g == cell.carry ? carry : ""));
    }
    return {node[cell.sum], node[cell.carry]};
}

struct Sum { Bus s; int carry_out, carry_15; };

static Sum ripple(Circuit& c, const Bus& a, const Bus& b, int carry, const AdderCell* custom) {
    Sum out{{}, 0, 0};
    for (int i = 0; i < 16; i++) {
        c.open("fa" + n(i), "Full adder " + n(i));
        if (i == 15) out.carry_15 = carry;
        const SumCarry r = custom ? custom_adder(c, *custom, {a[i], b[i], carry}, "S" + n(i), "C" + n(i + 1))
                                  : full_adder(c, a[i], b[i], carry, n(i));
        c.close();
        out.s.push_back(r.sum);
        carry = r.carry;
    }
    out.carry_out = carry;
    return out;
}

// Carries of one group of four from its propagate and generate signals:
//   C1 = G0 + P0.C0,  C2 = G1 + P1.G0 + P1.P0.C0,  ...
static int lookahead(Circuit& c, const Bus& p, const Bus& g, int carry, int count, const std::string& label) {
    Bus terms;
    for (int from = count - 1; from >= 0; from--) {
        Bus product = {g[from]};
        for (int k = from + 1; k < count; k++) product.push_back(p[k]);
        terms.push_back(c.tree(Gate::And, product));
    }
    if (carry >= 0) {
        Bus product = {carry};
        for (int k = 0; k < count; k++) product.push_back(p[k]);
        terms.push_back(c.tree(Gate::And, product));
    }
    return c.tree(Gate::Or, terms, label);
}

static Sum carry_lookahead(Circuit& c, const Bus& a, const Bus& b, int carry) {
    Bus p, g, group_p, group_g;
    c.open("pg", "P and G");
    for (int i = 0; i < 16; i++) {
        p.push_back(c.Xor(a[i], b[i], "P" + n(i)));
        g.push_back(c.And(a[i], b[i], "G" + n(i)));
    }
    c.close();
    auto four = [](const Bus& bus, int k) { return Bus(bus.begin() + 4 * k, bus.begin() + 4 * k + 4); };
    c.open("groups", "Group carries");
    for (int k = 0; k < 4; k++) {
        group_p.push_back(c.tree(Gate::And, four(p, k), "PG" + n(k)));
        group_g.push_back(lookahead(c, four(p, k), four(g, k), -1, 4, "GG" + n(k)));
    }
    Bus into = {carry};                                  // carry into each group, and out of the last
    for (int k = 1; k <= 4; k++) into.push_back(lookahead(c, group_p, group_g, carry, k, "C" + n(4 * k)));
    c.close();
    Sum out{{}, into[4], 0};
    for (int k = 0; k < 4; k++) {
        c.open("group" + n(k), "Bits " + n(4 * k) + " to " + n(4 * k + 3));
        for (int i = 0; i < 4; i++) {
            const int bit = 4 * k + i;
            const int cin = i == 0 ? into[k] : lookahead(c, four(p, k), four(g, k), into[k], i, "C" + n(bit));
            if (bit == 15) out.carry_15 = cin;
            out.s.push_back(c.Xor(p[bit], cin, "S" + n(bit)));
        }
        c.close();
    }
    return out;
}

static Sum build_adder(Circuit& c, Adder kind, const Bus& a, const Bus& b, int sub, const AdderCell* custom) {
    c.open("invert", "B inverter");
    Bus inverted;
    for (int i = 0; i < 16; i++) inverted.push_back(c.Xor(b[i], sub, "B'" + n(i)));
    c.close();
    c.open("adder", kind == Adder::Lookahead ? "Carry-lookahead adder" : kind == Adder::Custom ? "Your adder" : "Ripple-carry adder");
    const Sum out = kind == Adder::Lookahead ? carry_lookahead(c, a, inverted, sub)
                                             : ripple(c, a, inverted, sub, kind == Adder::Custom ? custom : nullptr);
    c.close();
    return out;
}

Circuit make_half_adder() {
    Circuit c("half_adder", "Half adder");
    const int a = c.input("A", 1)[0], b = c.input("B", 1)[0];
    c.output("S", {c.Xor(a, b, "S")}, {"A ⊕ B"});
    c.output("C", {c.And(a, b, "C")}, {"A·B"});
    return c;
}

Circuit make_full_adder() {
    Circuit c("full_adder", "Full adder");
    const int a = c.input("A", 1)[0], b = c.input("B", 1)[0], cin = c.input("Cin", 1)[0];
    const SumCarry r = full_adder(c, a, b, cin, "");
    c.output("S", {r.sum}, {"A ⊕ B ⊕ Cin"});
    c.output("Cout", {r.carry}, {"A·B + (A ⊕ B)·Cin"});
    return c;
}

Circuit make_cell(const AdderCell& cell, int inputs) {
    Circuit c(inputs == 2 ? "half_adder_custom" : "full_adder_custom", inputs == 2 ? "Your half adder" : "Your full adder");
    std::vector<int> node = {c.input("A", 1)[0], c.input("B", 1)[0]};
    if (inputs == 3) node.push_back(c.input("Cin", 1)[0]);
    const char* carry = inputs == 2 ? "C" : "Cout";
    const SumCarry r = custom_adder(c, cell, node, "S", carry);
    c.output("S", {r.sum});
    c.output(carry, {r.carry});
    return c;
}

Circuit make_adder(Adder kind, const AdderCell* custom) {
    Circuit c(kind == Adder::Lookahead ? "adder_lookahead" : kind == Adder::Custom ? "adder_custom" : "adder_ripple",
              kind == Adder::Lookahead ? "16-bit carry-lookahead adder" : kind == Adder::Custom ? "Your 16-bit adder" : "16-bit ripple-carry adder");
    const Bus a = c.input("A", 16), b = c.input("B", 16);
    const int sub = c.input("Sub", 1)[0];
    const Sum r = build_adder(c, kind, a, b, sub, custom);
    c.output("S", r.s);
    c.output("Cout", {r.carry_out});
    c.output("C15", {r.carry_15});
    return c;
}

// ------------------------------------------------------------ ALU

// Barrel shifter over 17 bits: the extra position catches the last bit shifted out.
static Bus barrel(Circuit& c, Bus bits, const Bus& amount, bool left) {
    for (int stage = 0; stage < 4; stage++) {
        const int by = 1 << stage;
        c.open("by" + n(by), "Shift by " + n(by));
        Bus moved(17);
        for (int i = 0; i < 17; i++) {
            const int from = left ? i - by : i + by;
            moved[i] = from >= 0 && from < 17 ? bits[from] : c.zero();
        }
        bits = c.mux2(amount[stage], bits, moved, (left ? "L" : "R") + n(by) + "_");
        c.close();
    }
    return bits;
}

Circuit make_alu(Adder kind, const AdderCell* custom) {
    Circuit c("alu", "Arithmetic logic unit");
    const Bus a = c.input("A", 16), b = c.input("B", 16);
    const int sub = c.input("Sub", 1)[0];
    const Bus s = c.input("AluS", 3);
    const Bus x = c.input("X", 16);                 // result of the word-level multiply/divide block
    const Bus xf = c.input("XF", 2);                // its carry and overflow
    c.zero();

    const Sum sum = build_adder(c, kind, a, b, sub, custom);

    c.open("logic", "Logic unit");
    Bus land, lor, lxor, lnot;
    for (int i = 0; i < 16; i++) {
        c.open("bit" + n(i), "Logic bit " + n(i));
        land.push_back(c.And(a[i], b[i], "AND" + n(i)));
        lor.push_back(c.Or(a[i], b[i], "OR" + n(i)));
        lxor.push_back(c.Xor(a[i], b[i], "XOR" + n(i)));
        lnot.push_back(c.Not(a[i], "NOT" + n(i)));
        c.close();
    }
    c.close();

    const Bus amount(b.begin(), b.begin() + 4);
    Bus wide_left = a, wide_right = {c.zero()};
    wide_left.push_back(c.zero());
    wide_right.insert(wide_right.end(), a.begin(), a.end());
    c.open("shl", "Left shifter");
    const Bus left = barrel(c, wide_left, amount, true);
    c.close();
    c.open("shr", "Right shifter");
    const Bus right = barrel(c, wide_right, amount, false);
    c.close();

    c.open("result", "Result multiplexer");
    c.open("decode", "Operation decoder");
    const Bus pick = c.decoder(s, "Sel");
    c.close();
    const Bus r = c.select(pick, {sum.s, land, lor, lxor, lnot, Bus(left.begin(), left.begin() + 16),
                                  Bus(right.begin() + 1, right.end()), x}, "R");
    c.close();

    c.open("flags", "Flag logic");
    const int zero = c.Not(c.tree(Gate::Or, r, "any"), "Z");
    const int borrow = c.Xor(sum.carry_out, sub, "carry/borrow");
    const int carry = c.tree(Gate::Or, {c.And(borrow, pick[ALU_ADD]), c.And(left[16], pick[ALU_SHL]),
                                        c.And(right[0], pick[ALU_SHR]), c.And(xf[0], pick[ALU_EXTERNAL])}, "C");
    const int overflow = c.Or(c.And(c.Xor(sum.carry_out, sum.carry_15, "C16⊕C15"), pick[ALU_ADD]),
                              c.And(xf[1], pick[ALU_EXTERNAL]), "V");
    c.close();

    c.output("R", r);
    c.output("F", {zero, carry, r[15], overflow},
             {"¬(R15 + R14 + … + R0)", "(C16 ⊕ Sub)·Sel0 + outL·Sel5 + outR·Sel6 + XC·Sel7", "R15",
              "(C16 ⊕ C15)·Sel0 + XV·Sel7"});
    c.output("Cout", {sum.carry_out});
    return c;
}

// Instructions are 2 bytes, so counting starts at bit 1: a chain of half adders.
Circuit make_incrementer() {
    Circuit c("incrementer", "Program counter incrementer");
    const Bus x = c.input("X", 16);
    int carry = c.input("En", 1)[0];
    Bus out = {x[0]};
    for (int i = 1; i < 16; i++) {
        c.open("ha" + n(i), "Half adder " + n(i));
        out.push_back(c.Xor(x[i], carry, "Y" + n(i)));
        if (i < 15) carry = c.And(x[i], carry, "C" + n(i + 1));
        c.close();
    }
    c.output("Y", out);
    return c;
}

// +2 is 0000000000000010 and -2 is 1111111111111110: bit 1 is always 1, the rest are Down.
Circuit make_stack_step() {
    Circuit c("stack_step", "Stack pointer adder");
    const Bus x = c.input("X", 16);
    const int down = c.input("Down", 1)[0];
    Bus out = {x[0], c.Not(x[1], "Y1")};
    int carry = x[1];
    for (int i = 2; i < 16; i++) {
        c.open("fa" + n(i), "Full adder " + n(i));
        const SumCarry r = full_adder(c, x[i], down, carry, n(i));
        c.close();
        out.push_back(r.sum);
        carry = r.carry;
    }
    c.output("Y", out);
    return c;
}

// ------------------------------------------------------------ moving values

Circuit make_register_read() {
    Circuit c("register_read", "Register read multiplexer");
    std::vector<Bus> regs;
    for (int i = 0; i < 8; i++) regs.push_back(c.input("R" + n(i) + "_", 16));
    const Bus sel = c.input("Sel", 3);
    c.open("decode", "3-to-8 decoder");
    const Bus pick = c.decoder(sel, "Sel");
    c.close();
    c.output("Y", c.select(pick, regs, "Y"));
    return c;
}

Circuit make_register_write() {
    Circuit c("register_write", "Register write decoder");
    const Bus sel = c.input("Sel", 3);
    const int enable = c.input("En", 1)[0];
    const Bus pick = c.decoder(sel, "Sel");
    Bus out;
    std::vector<std::string> equations;
    for (int i = 0; i < 8; i++) {
        out.push_back(c.And(pick[i], enable, "WE" + n(i)));
        equations.push_back("Sel" + n(i) + "·RegWrite");
    }
    c.output("WE", out, equations);
    return c;
}

Circuit make_selector(const std::string& name, const std::string& title, const std::vector<std::string>& choices) {
    Circuit c(name, title);
    std::vector<Bus> data;
    for (const std::string& choice : choices) data.push_back(c.input(choice, 16));
    int width = 0;
    while (1 << width < int(choices.size())) width++;
    const Bus sel = c.input("Sel", width);
    c.open("decode", "Decoder");
    Bus pick = c.decoder(sel, "Sel");
    c.close();
    pick.resize(choices.size());
    c.output("Y", c.select(pick, data, "Y"));
    return c;
}

// ------------------------------------------------------------ control equations

const Line INSTRUCTIONS[34] = {
    {"NOP", NOP}, {"HALT", HALT}, {"INT", INT}, {"IRET", IRET},
    {"MOV", MOV}, {"LOADI", LOADI}, {"LOAD", LOAD}, {"STORE", STORE},
    {"ADD", ADD}, {"SUB", SUB}, {"MUL", MUL}, {"DIV", DIV}, {"INC", INC}, {"DEC", DEC}, {"NEG", NEG}, {"MOD", MOD},
    {"AND", AND}, {"OR", OR}, {"XOR", XOR}, {"NOT", NOT}, {"SHL", SHL}, {"SHR", SHR},
    {"CMP", CMP}, {"JMP", JMP}, {"JZ", JZ}, {"JNZ", JNZ}, {"JC", JC}, {"JN", JN}, {"JO", JO}, {"JNC", JNC},
    {"PUSH", PUSH}, {"POP", POP}, {"CALL", CALL}, {"RET", RET},
};

const char* const STATE_NAMES[STATES] = {
    "FETCH", "DECODE", "FETCH2", "EXECUTE", "MEMORY", "MEMORY2", "WRITEBACK",
    "TRAP1", "TRAP2", "TRAP3", "HALTED", "FAULT"};

namespace {

// A Boolean expression that is gates and readable text at the same time, so the equation
// shown on screen is by construction the circuit that runs.
struct E {
    Circuit* c;
    int node;
    std::string text;
    bool sum = false;          // needs brackets inside a product
    std::string factor() const { return sum ? "(" + text + ")" : text; }
};
E operator*(const E& a, const E& b) { return {a.c, a.c->And(a.node, b.node), a.factor() + "·" + b.factor()}; }
E operator+(const E& a, const E& b) { return {a.c, a.c->Or(a.node, b.node), a.text + " + " + b.text, true}; }
E operator^(const E& a, const E& b) { return {a.c, a.c->Xor(a.node, b.node), a.factor() + " ⊕ " + b.factor(), true}; }
E operator!(const E& a) { 
    const bool product = a.text.find("·") != std::string::npos && !a.sum;
    return {a.c, a.c->Not(a.node), "¬" + (product ? "(" + a.text + ")" : a.factor())};
}

E named(E e, const std::string& name) {          // use a signal's name in later equations
    if (!e.c->labels[e.node].empty()) e.node = e.c->gate(Gate::Buf, e.node, e.node);
    e.c->labels[e.node] = name;
    e.c->terms.push_back({name, e.text});
    e.text = name;
    e.sum = false;
    return e;
}

struct Control {
    Circuit c;
    Bus lines, states;
    Control(const char* name, const char* title) : c(name, title) {}

    void take_lines() { lines = c.input("I", LINES); for (int i = 0; i < LINES; i++) c.labels[lines[i]] = i == ILLEGAL ? "ILLEGAL" : INSTRUCTIONS[i].name; }
    void take_states() { states = c.input("S", STATES); for (int i = 0; i < STATES; i++) c.labels[states[i]] = STATE_NAMES[i]; }
    E in(const std::string& port) { return {&c, c.input(port, 1)[0], port}; }
    std::vector<E> bus(const std::string& port, int width, const std::vector<std::string>& names) {
        const Bus nodes = c.input(port, width);
        std::vector<E> out;
        for (int i = 0; i < width; i++) { c.labels[nodes[i]] = names[i]; out.push_back({&c, nodes[i], names[i]}); }
        return out;
    }
    E st(StateCode s) { return {&c, states[s], STATE_NAMES[s]}; }
    E op(u8 opcode) {
        for (int i = 0; i < 34; i++) if (INSTRUCTIONS[i].opcode == opcode) return {&c, lines[i], INSTRUCTIONS[i].name};
        return illegal();
    }
    E illegal() { return {&c, lines[ILLEGAL], "ILLEGAL"}; }
    E any(std::initializer_list<u8> opcodes) {   // OR of instruction lines
        Bus nodes;
        std::string text;
        for (u8 o : opcodes) { const E e = op(o); nodes.push_back(e.node); text += (text.empty() ? "" : " + ") + e.text; }
        return {&c, c.tree(Gate::Or, nodes), text, opcodes.size() > 1};
    }
    void signal(const std::string& name, const E& e) {
        int node = e.node;
        if (!c.labels[node].empty() && c.labels[node] != name) node = c.gate(Gate::Buf, node, node, name);
        c.labels[node] = name;
        std::string text = e.text;
        for (const auto& t : c.terms) if (t.first == text) text = t.second;     // say what it is, not its name
        c.output(name, {node}, {text});
    }
    void signal(const std::string& name, const std::vector<E>& low_first) {
        Bus nodes;
        std::vector<std::string> text;
        for (size_t i = 0; i < low_first.size(); i++) {
            int node = low_first[i].node;
            if (!c.labels[node].empty()) node = c.gate(Gate::Buf, node, node);
            c.labels[node] = name + n(int(i));
            nodes.push_back(node);
            text.push_back(low_first[i].text);
        }
        c.output(name, nodes, text);
    }
};

}  // namespace

Circuit make_decoder() {
    Circuit c("decoder", "Instruction decoder");
    const Bus op = c.input("OP", 6);
    c.open("operation", "Operation decoder (3 to 8)");
    const Bus o = c.decoder({op[0], op[1], op[2]}, "O");
    c.close();
    c.open("group", "Group decoder (3 to 8)");
    const Bus g = c.decoder({op[3], op[4], op[5]}, "G");
    c.close();
    c.open("lines", "Instruction lines");
    Bus lines;
    std::vector<std::string> equations;
    for (const Line& line : INSTRUCTIONS) {
        lines.push_back(c.And(g[line.opcode >> 3], o[line.opcode & 7], line.name));
        equations.push_back("G" + n(line.opcode >> 3) + "·O" + n(line.opcode & 7));
    }
    lines.push_back(c.Not(c.tree(Gate::Or, lines), "ILLEGAL"));
    equations.push_back("¬(any instruction line)");
    c.close();
    c.output("I", lines, equations);
    return c;
}

// Settings that depend only on which instruction it is and which state we are in.
Circuit make_control() {
    Control k("control", "Control unit: selections");
    k.take_lines();
    const std::vector<E> st = k.bus("ST", 4, {"Q0", "Q1", "Q2", "Q3"});
    const E m = k.in("M");
    const std::vector<E> mode = k.bus("MODE", 2, {"Mode0", "Mode1"});
    Circuit& c = k.c;

    c.open("state", "State decoder (4 to 16)");
    k.states = c.decoder({st[0].node, st[1].node, st[2].node, st[3].node}, "state");
    k.states.resize(STATES);
    for (int i = 0; i < STATES; i++) c.labels[k.states[i]] = STATE_NAMES[i];
    c.close();
    std::vector<std::string> codes;
    for (int i = 0; i < STATES; i++) {
        std::string t;
        for (int b = 3; b >= 0; b--) t += std::string(t.empty() ? "" : "·") + (i >> b & 1 ? "Q" : "¬Q") + n(b);
        codes.push_back(t);
        c.terms.push_back({STATE_NAMES[i], t});
    }
    c.output("S", k.states, codes);

    c.open("mode", "Addressing mode");
    const E memory = named(k.any({LOAD, STORE}), "MEMOP");
    const E direct = named(memory * !mode[1] * !mode[0], "DIRECT");
    const E indirect = named(memory * !mode[1] * mode[0], "INDIRECT");
    const E stack = named(memory * mode[1] * mode[0], "STACKREL");
    const E imm = named(m * k.any({ADD, SUB, MUL, DIV, MOD, AND, OR, XOR, CMP}), "IMMEDIATE");
    c.close();

    c.open("signals", "Signals");
    k.signal("HasExt", k.any({LOADI, JMP, JZ, JNZ, JC, JN, JO, JNC, CALL}) + imm + memory * !indirect);
    k.signal("ASrc", {k.any({INC, DEC, NEG}) + direct, k.op(NEG) + direct + stack});
    const E ext = named(imm + memory * !indirect, "USE_EXT");
    const E one = named(k.any({INC, DEC}), "USE_ONE");
    const E none = named(k.op(NOT) + indirect, "USE_ZERO");
    k.signal("BSrc", {ext + one + none, k.op(NEG) + one, k.any({SHL, SHR}) + none});
    k.signal("AluS", {k.any({AND, XOR, SHL, MUL, DIV, MOD}), k.any({OR, XOR, SHR, MUL, DIV, MOD}),
                      k.any({NOT, SHL, SHR, MUL, DIV, MOD})});
    k.signal("Sub", k.any({SUB, DEC, NEG, CMP}));
    k.signal("WBSrc", {k.any({LOAD, POP, LOADI}), k.any({MOV, LOADI})});
    k.signal("FetchSrc", k.st(ST_FETCH2));
    const E stack_op = named(k.any({PUSH, POP, CALL, RET, IRET}), "STACKOP");
    k.signal("AddrSrc", {k.st(ST_MEMORY) * memory + k.st(ST_TRAP3),
                         k.st(ST_MEMORY) * stack_op + k.st(ST_MEMORY2) + k.st(ST_TRAP1) + k.st(ST_TRAP2) + k.st(ST_TRAP3)});
    k.signal("DataSrc", {k.st(ST_MEMORY) * k.op(CALL) + k.st(ST_TRAP2), k.st(ST_TRAP1)});
    k.signal("MemRead", k.st(ST_FETCH) + k.st(ST_FETCH2) + k.st(ST_MEMORY) * k.any({LOAD, POP, RET, IRET}) +
                            k.st(ST_MEMORY2) + k.st(ST_TRAP3));
    k.signal("MemWrite", k.st(ST_MEMORY) * k.any({STORE, PUSH, CALL}) + k.st(ST_TRAP1) + k.st(ST_TRAP2));
    k.signal("SPDown", !(k.st(ST_MEMORY) + k.st(ST_MEMORY2)));
    k.signal("FlagSrc", k.st(ST_MEMORY2));
    c.close();
    return c;
}

Circuit make_trap() {
    Control k("trap", "Exception logic");
    k.take_lines();
    k.take_states();
    Circuit& c = k.c;
    const Bus b = c.input("B", 16);
    const std::vector<E> number = k.bus("N", 4, {"N0", "N1", "N2", "N3"});
    const E pending = k.in("Pending"), fetch_odd = k.in("FetchOdd"), no_exec = k.in("NotExec");
    const E odd = k.in("DataOdd"), is_protected = k.in("Protected");
    const E full = k.in("StackFull"), empty = k.in("StackEmpty"), low = k.in("StackShort");
    const E deny_access = k.in("DenyAccess"), deny_store = k.in("DenyStore");      // from the memory mapper
    const E stack_missing = k.in("StackMissing");                                  // no RAM under the stack (frame 14)

    c.open("conditions", "Fault conditions");
    c.terms.push_back({"AnyB", "B15 + B14 + … + B0"});
    const E b_zero = named(!E{&c, c.tree(Gate::Or, b, "AnyB"), "AnyB"}, "BZero");
    const E fetch_bad = named(fetch_odd + no_exec, "FetchBad");
    const E run = named(k.st(ST_EXECUTE) * !pending, "RUN");
    const E under = named(run * (k.any({POP, RET}) * empty + k.op(IRET) * low), "Underflow");
    const E over = named(run * k.any({PUSH, CALL}) * full, "Overflow");
    const E access = named(k.st(ST_EXECUTE) * pending + run * k.any({LOAD, STORE}) * odd +
                               run * k.op(STORE) * is_protected + k.st(ST_FETCH2) * fetch_bad +
                               run * k.any({LOAD, STORE}) * deny_access + run * k.op(STORE) * deny_store +
                               run * k.any({PUSH, POP, CALL, RET, IRET}) * stack_missing, "BadMemory");
    const E opcode = named(run * k.illegal(), "BadOpcode");
    const E divide = named(run * k.any({DIV, MOD}) * b_zero, "DivZero");
    const E software = named(run * k.op(INT), "Software");
    c.close();

    c.open("encoder", "Priority encoder");            // vectors 12, 11, 10, 9, 8
    const E p11 = named(over * !under, "P11");
    const E no11 = named(!(under + over), "No11_12");
    const E p10 = named(access * no11, "P10");
    const E no10 = named(no11 * !access, "No10_12");
    const E p9 = named(opcode * no10, "P9");
    const E hardware = named(under + over + access + opcode + divide, "Hardware");
    k.signal("VEC", {p9 + p11 + software * number[0], p10 + p11 + software * number[1],
                     under + software * number[2], hardware + software * number[3]});
    c.close();
    k.signal("TrapReq", hardware + software);
    k.signal("FetchBad", fetch_bad);
    return c;
}

// Decides what is stored on the next clock edge, and which state follows.
Circuit make_sequencer() {
    Control k("sequencer", "Control unit: sequencer");
    k.take_lines();
    k.take_states();
    Circuit& c = k.c;
    const std::vector<E> f = k.bus("F", 4, {"Z", "C", "N", "V"});
    const Bus handler = c.input("H", 16);
    const E wait = k.in("Wait"), trap = k.in("TrapReq"), no_room = k.in("NoRoom");
    const E fetch_bad = k.in("FetchBad"), has_ext = k.in("HasExt"), pending = k.in("Pending");

    c.open("branch", "Branch condition");
    const E flag = named(f[0] * k.any({JZ, JNZ}) + f[1] * k.any({JC, JNC}) + f[2] * k.op(JN) + f[3] * k.op(JO), "FLAG");
    const E invert = named(k.any({JNZ, JNC}), "INVERT");
    const E taken = named(k.op(JMP) + k.any({JZ, JNZ, JC, JN, JO, JNC}) * (flag ^ invert), "Taken");
    c.close();

    c.open("gating", "Trap and wait gating");
    c.terms.push_back({"AnyH", "H15 + H14 + … + H0"});
    const E ready = named(!wait, "Ready");
    const E missing = named(!E{&c, c.tree(Gate::Or, handler, "AnyH"), "AnyH"} + no_room, "NoHandler");
    const E enter = named(trap * !missing, "EnterTrap");
    const E stop = named(trap * missing, "StopCPU");
    const E go = named(k.st(ST_EXECUTE) * !trap * ready, "GO");
    const E memory = named(k.st(ST_MEMORY) * ready, "MEM_DONE");
    const E memory2 = named(k.st(ST_MEMORY2) * ready, "MEM2_DONE");
    const E t1 = named(k.st(ST_TRAP1) * ready, "T1_DONE");
    const E t2 = named(k.st(ST_TRAP2) * ready, "T2_DONE");
    const E t3 = named(k.st(ST_TRAP3) * ready, "T3_DONE");
    const E fetch2_ok = named(k.st(ST_FETCH2) * !fetch_bad, "FETCH2_OK");
    c.close();

    c.open("writes", "Write enables");
    const E alu_op = named(k.any({ADD, SUB, MUL, DIV, INC, DEC, NEG, MOD, AND, OR, XOR, NOT, SHL, SHR}), "ALUOP");
    const E quick = named(k.any({NOP, CMP, JMP, JZ, JNZ, JC, JN, JO, JNC}), "QUICK");
    const E returns = named(k.any({RET, IRET}), "RETURNS");
    k.signal("IRWrite", k.st(ST_FETCH) * !fetch_bad);
    k.signal("PendSet", k.st(ST_FETCH) * fetch_bad);
    k.signal("EXTWrite", fetch2_ok);
    k.signal("NPCWrite", k.st(ST_FETCH) + k.st(ST_FETCH2));
    k.signal("AOWrite", go);
    k.signal("FlagWrite", go * (alu_op + k.op(CMP)) + memory2);
    k.signal("MDRWrite", memory * k.any({LOAD, POP}));
    k.signal("RegWrite", k.st(ST_WRITEBACK));
    k.signal("SPWrite", enter + go * k.any({PUSH, CALL}) + memory * (k.op(POP) + returns) + memory2 + t1);
    k.signal("PCWrite", go * quick + memory * (k.any({STORE, PUSH, CALL}) + returns) + k.st(ST_WRITEBACK) + t3);
    k.signal("PCSrc", {k.st(ST_EXECUTE) * taken + k.st(ST_MEMORY) * k.op(CALL),
                       k.st(ST_MEMORY) * returns + k.st(ST_TRAP3)});
    k.signal("Taken", taken);
    k.signal("EnterTrap", enter);
    k.signal("StopCPU", stop);
    c.close();

    c.open("next", "Next state");
    const E want_ext = named(k.st(ST_DECODE) * has_ext * !pending, "WANT_EXT");
    const E busy = named(k.st(ST_EXECUTE) * !trap * wait, "EXEC_BUSY");
    const E next_decode = k.st(ST_FETCH);
    const E next_exec = named(k.st(ST_DECODE) * !(has_ext * !pending) + fetch2_ok + busy, "toEXECUTE");
    const E next_memory = named(go * k.any({LOAD, STORE, PUSH, POP, CALL, RET, IRET}) + k.st(ST_MEMORY) * wait, "toMEMORY");
    const E next_memory2 = named(memory * k.op(IRET) + k.st(ST_MEMORY2) * wait, "toMEMORY2");
    const E next_wb = named(go * (alu_op + k.any({MOV, LOADI})) + memory * k.any({LOAD, POP}), "toWRITEBACK");
    const E next_t1 = named(enter + k.st(ST_TRAP1) * wait, "toTRAP1");
    const E next_t2 = named(t1 + k.st(ST_TRAP2) * wait, "toTRAP2");
    const E next_t3 = named(t2 + k.st(ST_TRAP3) * wait, "toTRAP3");
    const E next_halt = named(go * k.op(HALT) + k.st(ST_HALTED), "toHALTED");
    const E next_fault = named(stop + k.st(ST_FAULT), "toFAULT");
    // Encoder from one line per state to the 4-bit code (FETCH is 0000: no line needed).
    k.signal("NS", {next_decode + next_exec + next_memory2 + next_t1 + next_t3 + next_fault,
                    want_ext + next_exec + next_wb + next_t1 + next_halt + next_fault,
                    next_memory + next_memory2 + next_wb + next_t1,
                    next_t2 + next_t3 + next_halt + next_fault});
    c.close();
    return c;
}

// ------------------------------------------------------------ devices

// Chooses what answers a data access. The register blocks use the three-to-eight decoder that
// boards use a 74138 for.
Circuit make_address_decoder() {
    Control k("address", "Address decoder");
    Circuit& c = k.c;
    std::vector<std::string> bits;
    for (int i = 0; i < 16; i++) bits.push_back("A" + n(i));
    const std::vector<E> a = k.bus("A", 16, bits);
    const E read = k.in("MemRead"), write = k.in("MemWrite"), fetch = k.in("Fetching");

    c.open("page", "Is it a device?");
    const E access = named((read + write) * !fetch, "ACCESS");
    const E page = named(a[15] * a[14] * (a[13] * a[12]), "PAGE_F");
    const E device = named(access * page, "DEVICE");
    const E memory = named(access * !page, "MEMORY");
    c.close();

    c.open("video", "Video memory");
    const E picture = named(device * !a[11], "PICTURE");
    const E text = named(device * (a[11] * a[10]), "TEXT");
    const E registers = device * (a[11] * !a[10]) * !(a[9] + a[8]);
    const E first = named(registers * !a[7], "REGISTERS");
    const E second = named(registers * a[7], "REGISTERS2");
    c.close();

    c.open("blocks", "Register blocks (3 to 8)");
    const Bus block = c.decoder({a[4].node, a[5].node, a[6].node}, "Y");
    c.close();

    c.open("select", "Device select");
    static const char* const NAMES[16] = {"KEYBOARD", "VIDEO", "TIMER", "SOUND", "DISK", "RANDOM", "IRQ", "SYSTEM",
                                          "MOUSE", "GRAPHICS", "BLITTER", "PANEL", "LINE", "SCENE", "MEMORY", "FRAMES"};
    Bus lines = {picture.node, text.node};
    std::vector<std::string> equations = {"PICTURE", "TEXT"};
    for (int i = 0; i < 8; i++) {
        c.labels[block[i]] = "Y" + n(i);
        std::string product;
        for (int b = 2; b >= 0; b--) product += std::string(product.empty() ? "" : "·") + (i >> b & 1 ? "" : "¬") + "A" + n(4 + b);
        c.terms.push_back({"Y" + n(i), product});
        lines.push_back(c.And(first.node, block[i], NAMES[i]));
        equations.push_back("REGISTERS·Y" + n(i));
    }
    for (int i = 0; i < 8; i++) {                                // these are F880 to F8FF
        lines.push_back(c.And(second.node, block[i], NAMES[8 + i]));
        equations.push_back("REGISTERS2·Y" + n(i));
    }
    c.close();
    c.output("CS", lines, equations);
    k.signal("RAM", memory);
    k.signal("IO", device);
    c.output("Reg", {a[1].node, a[2].node, a[3].node}, {"A1", "A2", "A3"});
    return c;
}

// The memory mapper (docs/MEMORY_BANKS.md, bank.hpp). The CPU's address keeps 16 bits; between it and the RAM the
// logical frame A15-A12 and the MEMORY registers give a 12-bit physical frame (4,096 frames, 16 MB; 4 MB installed).
// Frames 0, 1 and 3 keep their number; 4-14 come from the map; window A (0x2000) and window B (0xD000, when it is on)
// are BANK_BASE + their bank, from a 12-bit adder; while the kernel window is on, 0x2000 shows KERNEL_FRAME.
// It also says what the exception logic must refuse (exception 10): a frame that is not installed, and for an
// instruction fetched at 0x2000 or above a window whose bank is not below BANK_COUNT, window A while the kernel window
// is on, and a STORE to a kernel register. Used twice: on the memory bus for the frame, and on the address being computed for
// the checks.
Circuit make_bank_mapper() {
    Control k("mapper", "Memory mapper");
    Circuit& c = k.c;
    const auto names = [](const std::string& prefix, int width) {
        std::vector<std::string> out;
        for (int i = 0; i < width; i++) out.push_back(prefix + n(i));
        return out;
    };
    const std::vector<E> a = k.bus("A", 16, names("A", 16));
    const std::vector<E> pc = k.bus("PC", 3, {"PC13", "PC14", "PC15"});
    std::vector<std::vector<E>> map(16);
    for (int f = 4; f <= 14; f++) map[f] = k.bus("MAP" + n(f), 12, names("MAP" + n(f) + "_", 12));
    const std::vector<E> base = k.bus("BANK_BASE", 12, names("BASE", 12));
    const std::vector<E> count = k.bus("BANK_COUNT", 12, names("COUNT", 12));
    const std::vector<E> wa = k.bus("WINDOW", 16, names("WINDOW", 16));
    const std::vector<E> wb = k.bus("WINDOW_B", 16, names("WINDOW_B", 16));
    const std::vector<E> kf = k.bus("KERNEL_FRAME", 12, names("KFRAME", 12));
    const std::vector<E> control = k.bus("CONTROL", 2, {"KERNEL_WINDOW", "SECOND_WINDOW"});
    const auto nodes = [](const std::vector<E>& bus) { Bus out; for (const E& e : bus) out.push_back(e.node); return out; };

    c.open("logical", "Logical frame A15-A12");
    const Bus line = c.decoder({a[12].node, a[13].node, a[14].node, a[15].node}, "L");
    std::vector<E> l;
    for (int i = 0; i < 16; i++) l.push_back({&c, line[i], "L" + n(i)});
    c.close();

    c.open("windows", "Windows");
    const E kernel = named(l[2] * control[0], "KW");
    const E first = named(l[2] * !control[0], "WA");
    const E second = named(l[13] * control[1], "WB");
    const E window = named(first + second, "WINDOWED");
    const Bus bank = c.mux2(second.node, nodes(wa), nodes(wb), "BANK");
    c.close();

    c.open("adder", "BANK_BASE + bank: 12-bit ripple-carry adder");
    Bus sum;
    int carry = c.zero();
    for (int i = 0; i < 12; i++) {
        const int p = c.Xor(base[i].node, bank[i], "P" + n(i));
        sum.push_back(c.Xor(p, carry, "S" + n(i)));
        carry = c.Or(c.And(base[i].node, bank[i]), c.And(p, carry), "C" + n(i + 1));
    }
    sum.push_back(carry);                                     // S12: past frame 4,095
    c.close();

    c.open("bounds", "bank ≥ BANK_COUNT: carry of bank + ¬BANK_COUNT + 1");
    int borrow = c.one();
    for (int i = 0; i < 16; i++) {
        if (i < 12) {
            const int other = c.Not(count[i].node, "¬COUNT" + n(i));
            const int p = c.Xor(bank[i], other);
            borrow = c.Or(c.And(bank[i], other), c.And(p, borrow), i == 11 ? "GE11" : "");
        } else {
            borrow = c.Or(bank[i], borrow, i == 15 ? "GE" : "");         // BANK_COUNT has 12 bits: its bit is 0, ¬ is 1
        }
    }
    const E at_least{&c, borrow, "GE"};
    c.close();

    c.open("frame", "Physical frame");
    std::vector<E> frame;
    const E keep13 = named(l[13] * !control[1], "L13_MAP");
    for (int bit = 0; bit < 13; bit++) {
        Bus terms;
        if (bit < 12) {
            for (int f : {1, 3}) if (f >> bit & 1) terms.push_back(l[f].node);
            for (int f = 4; f <= 14; f++) {
                if (f == 13) continue;
                terms.push_back(c.And(l[f].node, map[f][bit].node));
            }
            terms.push_back(c.And(keep13.node, map[13][bit].node));
            terms.push_back(c.And(kernel.node, kf[bit].node));
        }
        terms.push_back(c.And(window.node, sum[bit]));
        frame.push_back({&c, c.tree(Gate::Or, terms, "F" + n(bit)), "F" + n(bit)});
    }
    k.signal("Frame", frame);
    c.close();

    c.open("guard", "What is refused");
    static_assert((FRAMES & (FRAMES - 1)) == 0 && FRAMES <= FRAME_LIMIT, "FRAMES: a power of two, at most 4,096");
    int top = 0;
    while (1u << top < FRAMES) top++;                         // frames from 2^top are not installed
    Bus beyond;
    for (int bit = top; bit < 13; bit++) beyond.push_back(frame[bit].node);
    const E absent = named(!l[15] * E{&c, c.tree(Gate::Or, beyond), "F" + n(top) + "-F12"}, "MISSING");
    k.signal("Missing", absent);
    const E outside = named(window * at_least, "OUTSIDE");
    const E user = named(pc[0] + pc[1] + pc[2], "USER");
    const E block = named(a[15] * a[14] * a[13] * a[12] * a[11] * !a[10] * !a[9] * !a[8] * a[7] * a[6] * a[5], "F8E_F8F");
    const E memory = named(block * !a[4], "MEMORY");          // F8E0-F8EF: all but WINDOW (reg 4) and WINDOW_B (reg 5)
    const E frames = named(block * a[4], "FRAMES");           // F8F0-F8FF: CLEAR (reg 1)
    const E kernel_register = named(memory * !(a[3] * !a[2]) + frames * !a[3] * !a[2] * a[1], "KREG");
    k.signal("DenyAccess", absent + user * (outside + kernel));
    k.signal("DenyStore", user * kernel_register);
    Bus high;                                                 // MAP14 from 2^top up: the stack's frame is not installed
    for (int bit = top; bit < 12; bit++) high.push_back(map[14][bit].node);
    k.signal("StackMissing", E{&c, c.tree(Gate::Or, high), "MAP14_" + n(top) + "-11"});
    c.close();
    return c;
}

// Sits between the exception logic and the sequencer. A device interrupt in FETCH looks to the
// sequencer like a fetch that failed and trapped at once, so nothing is fetched and PC is saved.
Circuit make_interrupt() {
    Control k("interrupt", "Interrupt unit");
    Circuit& c = k.c;
    const std::vector<E> asks = k.bus("Ask", 4, {"ASK_KEYBOARD", "ASK_TIMER", "ASK_SOUND", "ASK_PANEL"});
    const std::vector<E> enable = k.bus("Enable", 4, {"EN_KEYBOARD", "EN_TIMER", "EN_SOUND", "EN_PANEL"});
    const E busy = k.in("Busy"), fetch = k.in("FETCH");
    const std::vector<E> v = k.bus("V", 4, {"V0", "V1", "V2", "V3"});
    const E trap = k.in("Trap"), bad = k.in("Bad");
    c.open("request", "Request");
    const E want = named(asks[0] * enable[0] + asks[1] * enable[1] + asks[2] * enable[2], "REQUEST");
    const E panel = named(asks[3] * enable[3], "PANEL");
    k.signal("Take", (want + panel) * !busy * fetch);
    c.close();
    const E take{&c, c.out[0].nodes[0], "Take"};
    c.open("merge", "Vector 13 or 14, trap request");
    k.signal("VEC", {v[0] + take * !panel, v[1] + take * panel, v[2] + take, v[3] + take});
    k.signal("TrapReq", trap + take);
    k.signal("FetchBad", bad + take);
    c.close();
    return c;
}

// ------------------------------------------------------------ storage

// The classic six-NAND positive-edge flip-flop. One of the NANDs has three inputs, built
// here as AND + NAND. Pairs of gates feed back on each other, which is what remembers.
Circuit make_flip_flop() {
    Circuit c("flip_flop", "D flip-flop");
    c.feedback = true;
    const int d = c.input("D", 1)[0], clk = c.input("CLK", 1)[0];
    c.gate(Gate::Nand, 5, 3, "n1");          // node 2
    c.gate(Gate::Nand, 2, clk, "S̄");         // node 3
    c.gate(Gate::Nand, 8, 5, "R̄");           // node 4, through the buffer at 8
    c.gate(Gate::Nand, 4, d, "n4");          // node 5
    c.gate(Gate::Nand, 3, 7, "Q");           // node 6
    c.gate(Gate::Nand, 4, 6, "Q̄");           // node 7
    c.gate(Gate::And, 3, clk, "S̄·CLK");      // node 8
    c.power_on = {0, 0, ALL, ALL, ALL, ALL, 0, ALL, 0};       // holding 0, clock low
    c.output("Q", {6});
    c.output("Qn", {7});
    return c;
}

}  // namespace v16
