;! title: ALU self-test
;! about: Patterns chosen so that a broken ALU gives itself away. Break a wire, then look for the first error.
;! expect: R0 = 1

; A good test makes every wire 0 once and 1 once, in a way that changes an answer. Open the ALU
; and choose "Try every fault" to see how many of its wires this program checks.
;
; The program also judges itself, as a computer does when it is switched on. R6 collects every
; answer. R0 is 1 at the end if the collection is what a healthy processor makes, else 0.

        LOADI R6, 0
        LOADI R7, PATTERNS
NEXT:   LOAD  R1, [R7]
        LOAD  R2, [R7+2]
        ADD   R3, R1, R2
        CALL  COLLECT
        SUB   R3, R1, R2
        CALL  COLLECT
        AND   R3, R1, R2
        CALL  COLLECT
        OR    R3, R1, R2
        CALL  COLLECT
        XOR   R3, R1, R2
        CALL  COLLECT
        NOT   R3, R1
        CALL  COLLECT
        MUL   R3, R1, R2
        CALL  COLLECT
        SHL   R3, R1, 1
        SHR   R4, R1, 1
        XOR   R3, R4
        SHL   R4, R1, 2
        XOR   R3, R4
        SHR   R4, R1, 2
        XOR   R3, R4
        SHL   R4, R1, 4
        XOR   R3, R4
        SHR   R4, R1, 4
        XOR   R3, R4
        SHL   R4, R1, 8
        XOR   R3, R4
        SHR   R4, R1, 8
        XOR   R3, R4
        SHL   R4, R1, 15
        XOR   R3, R4
        SHR   R4, R1, 15
        XOR   R3, R4
        CALL  COLLECT
        ADD   R7, 4
        CMP   R7, PATTERNS_END
        JNZ   NEXT

        LOADI R0, 0
        CMP   R6, 0x71D5        ; what a healthy processor collects
        JNZ   DONE
        INC   R0
DONE:   HALT

; Turn R6 by one bit and mix in the answer, so that the order counts too.
COLLECT:
        SHL   R4, R6, 1
        SHR   R5, R6, 15
        OR    R6, R4, R5
        XOR   R6, R3
        RET

        .data
PATTERNS:
        .word 0x0000, 0x0000    ; all wires 0
        .word 0xFFFF, 0x0001    ; the longest carry
        .word 0xFFFF, 0xFFFF
        .word 0x0000, 0xFFFF
        .word 0x5555, 0xAAAA    ; neighbours differ
        .word 0xAAAA, 0xAAAA
        .word 0x5555, 0x5555    ; a carry from every second stage
        .word 0xAAAA, 0x5555
        .word 0x7FFF, 0x8000    ; signs
        .word 0x8000, 0x8000
        .word 0x3333, 0xCCCC
        .word 0x1248, 0x8421
PATTERNS_END:
