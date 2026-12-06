// Every combinational circuit in the V16 hardware model, built from gates.
// docs/HARDWARE.md explains each one.
#pragma once
#include <optional>
#include "netlist.hpp"

namespace v16 {

enum class Adder { Ripple, Lookahead, Custom };

// A one-bit half or full adder supplied from outside (the circuit builder). Nodes 0 and 1 are A
// and B, node 2 of a full adder is the carry in, and the gates drive the nodes after them.
struct AdderCell {
    std::vector<Cell> gates;
    int sum = 0, carry = 0;
};

// ---- arithmetic
Circuit make_half_adder();
Circuit make_full_adder();
Circuit make_cell(const AdderCell& cell, int inputs);                // the circuit builder's own drawing
Circuit make_adder(Adder kind, const AdderCell* custom = nullptr);   // A, B, Sub -> S, Cout, C15
Circuit make_alu(Adder kind, const AdderCell* custom = nullptr);
Circuit make_incrementer();       // X, En -> X + 2 when En
Circuit make_stack_step();        // SP, Down -> SP - 2 or SP + 2

// ---- moving values
Circuit make_register_read();     // eight registers, Sel -> one of them
Circuit make_register_write();    // Sel, En -> one enable line per register
Circuit make_selector(const std::string& name, const std::string& title, const std::vector<std::string>& choices);

// ---- control
Circuit make_decoder();           // opcode -> one line per instruction
Circuit make_control();           // instruction lines, state -> multiplexer and ALU settings
Circuit make_trap();              // fault conditions -> trap request and vector number
Circuit make_sequencer();         // everything -> write enables and next state

// ---- devices
Circuit make_address_decoder();   // data address -> one select line for memory or a device
Circuit make_bank_mapper();       // logical frame, MEMORY registers -> physical frame; what is refused
Circuit make_interrupt();         // device requests -> a trap request in FETCH

// ---- storage
Circuit make_flip_flop();         // positive-edge D flip-flop from six NAND gates

// The order of the instruction lines between the control circuits.
constexpr int LINES = 35;                       // 34 instructions and ILLEGAL
constexpr int ILLEGAL = 34;
extern const struct Line { const char* name; u8 opcode; } INSTRUCTIONS[34];

enum StateCode : u8 {
    ST_FETCH, ST_DECODE, ST_FETCH2, ST_EXECUTE, ST_MEMORY, ST_MEMORY2, ST_WRITEBACK,
    ST_TRAP1, ST_TRAP2, ST_TRAP3, ST_HALTED, ST_FAULT, STATES
};
extern const char* const STATE_NAMES[STATES];

// ALU result selector codes (signal AluS)
enum AluSelect : u8 { ALU_ADD, ALU_AND, ALU_OR, ALU_XOR, ALU_NOT, ALU_SHL, ALU_SHR, ALU_EXTERNAL };

}  // namespace v16
