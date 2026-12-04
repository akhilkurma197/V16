;! title: Arithmetic and the ALU
;! about: Load two numbers and run them through every arithmetic unit.
;! expect: R3 = 30, R4 = 10, R5 = 200, R6 = 2, R7 = -10

        LOADI R1, 10
        LOADI R2, 20
        ADD   R3, R1, R2        ; 10 + 20
        SUB   R4, R2, R1        ; 20 - 10
        MUL   R5, R1, R2        ; 10 * 20
        DIV   R6, R2, R1        ; 20 / 10
        SUB   R7, R1, R2        ; 10 - 20 is negative: watch N and C
        HALT
