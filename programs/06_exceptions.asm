;! title: Processor exceptions
;! about: Cause four different faults. Each is caught by its own handler and the program carries on.
;! expect: R1 = 1, R2 = 1, R3 = 1, R4 = 1, R7 = 4

        .vector 8,  ON_DIVIDE
        .vector 9,  ON_OPCODE
        .vector 10, ON_MEMORY
        .vector 11, ON_OVERFLOW

        LOADI R5, 100
        DIV   R6, R5, R0        ; R0 is 0: division by zero
        .word 0xFC00            ; not an instruction: invalid opcode
        LOAD  R6, [101]         ; odd address: invalid memory access
        CALL  FOREVER           ; endless recursion: stack overflow
        HALT

FOREVER:
        CALL  FOREVER
        RET                     ; after the trap, every level returns

ON_DIVIDE:
        INC   R1
        INC   R7
        IRET
ON_OPCODE:
        INC   R2
        INC   R7
        IRET
ON_MEMORY:
        INC   R3
        INC   R7
        IRET
ON_OVERFLOW:
        INC   R4
        INC   R7
        IRET
