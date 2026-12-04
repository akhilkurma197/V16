// Gate-level netlists: gates connected by wires, evaluated from Boolean equations.
//
// A node is one gate (or one input pin) and also the wire it drives. Every value is a
// 64-bit word holding 64 independent test cases, so one pass evaluates 64 input sets.
// The interactive views use case 0 only.
#pragma once
#include <string>
#include <vector>
#include "isa.hpp"

namespace v16 {

enum class Gate : u8 { Input, Zero, One, Buf, Not, And, Or, Xor, Nand, Nor, Xnor };

constexpr u64 ALL = ~u64(0);

inline u64 apply(Gate type, u64 a, u64 b) {
    switch (type) {
        case Gate::Zero: return 0;
        case Gate::One: return ALL;
        case Gate::Input: case Gate::Buf: return a;
        case Gate::Not: return ~a;
        case Gate::And: return a & b;
        case Gate::Or: return a | b;
        case Gate::Xor: return a ^ b;
        case Gate::Nand: return ~(a & b);
        case Gate::Nor: return ~(a | b);
        case Gate::Xnor: return ~(a ^ b);
    }
    return 0;
}

inline int fan_in(Gate type) {
    if (type == Gate::Input || type == Gate::Zero || type == Gate::One) return 0;
    return type == Gate::Buf || type == Gate::Not ? 1 : 2;
}

struct Cell { Gate type; int a, b; };
struct Group { std::string name, title; int parent; };
struct Port { std::string name; std::vector<int> nodes; std::vector<std::string> equations; };
struct Stuck { int node; bool value; };
struct Change { int time, node; bool value; };

using Bus = std::vector<int>;
using Values = std::vector<u64>;

class Circuit {
public:
    std::string name, title;
    std::vector<Cell> cells;
    std::vector<std::string> labels;    // signal name of each node
    std::vector<int> group_of;
    std::vector<Group> groups;          // group 0 is the whole circuit
    std::vector<Port> in, out;
    std::vector<std::pair<std::string, std::string>> terms;    // named steps used in the equations
    bool feedback = false;              // true for latches and flip-flops
    Values power_on;                    // starting state when there is feedback

    Circuit(std::string name, std::string title);

    // ---- construction
    Bus input(const std::string& port, int width);
    void output(const std::string& port, const Bus& nodes, std::vector<std::string> equations = {});
    int gate(Gate type, int a, int b, std::string label = "");
    int And(int a, int b, std::string l = "") { return gate(Gate::And, a, b, std::move(l)); }
    int Or(int a, int b, std::string l = "") { return gate(Gate::Or, a, b, std::move(l)); }
    int Xor(int a, int b, std::string l = "") { return gate(Gate::Xor, a, b, std::move(l)); }
    int Not(int a, std::string l = "") { return gate(Gate::Not, a, a, std::move(l)); }
    int zero();
    int one();
    int tree(Gate type, Bus nodes, std::string label = "");   // balanced tree of 2-input gates
    Bus decoder(const Bus& select, const std::string& label); // select[0] is the low bit
    Bus select(const Bus& one_hot, const std::vector<Bus>& choices, const std::string& label);
    Bus mux2(int s, const Bus& when0, const Bus& when1, const std::string& label);
    void open(const std::string& name, const std::string& title);
    void close();

    // ---- evaluation
    Values blank() const { return power_on.empty() ? Values(cells.size()) : power_on; }
    void set(Values& v, int port, u64 value) const;            // same value in all 64 cases
    u64 get(const Values& v, int port, int lane = 0) const;
    void evaluate(Values& v) const;
    void evaluate(Values& v, const std::vector<Stuck>& faults) const;
    // Unit-delay simulation from the settled state in `v`: every gate takes one time
    // unit. Returns false if the circuit is still changing after `limit` units.
    bool settle(Values& v, const std::vector<u64>& inputs, std::vector<Change>& changes,
                const std::vector<Stuck>& faults = {}, int limit = 1000) const;

    // ---- facts
    int gate_count() const;
    std::vector<int> depths() const;                           // longest path to each node
    std::string json() const;

private:
    int group_ = 0;
    int zero_ = -1, one_ = -1;
};

std::string quote(const std::string& text);

}  // namespace v16
