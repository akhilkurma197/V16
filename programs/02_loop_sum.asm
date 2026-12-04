;! title: Sum of 1 to 10
;! about: A loop built from CMP, a conditional jump and an unconditional jump.
;! expect: R3 = 55

        LOADI R1, 1             ; counter
        LOADI R2, 10            ; last value
        LOADI R3, 0             ; running total

LOOP:   ADD   R3, R3, R1
        CMP   R1, R2
        JZ    END
        INC   R1
        JMP   LOOP

END:    HALT
