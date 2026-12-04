;! title: Stack and subroutines
;! about: CALL saves the return address, RET restores it, PUSH and POP protect registers.
;! expect: R0 = 42, R1 = 21, R2 = 7, R3 = 99

        LOADI R2, 7
        LOADI R3, 99
        LOADI R1, 21            ; argument
        CALL  DOUBLE            ; result comes back in R0
        HALT

DOUBLE: PUSH  R3                ; keep the caller's R3
        MOV   R3, R1
        ADD   R0, R3, R3
        POP   R3
        RET
