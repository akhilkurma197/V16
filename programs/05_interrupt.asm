;! title: Software interrupt
;! about: INT 1 jumps through the vector table; IRET restores the flags and continues.
;! expect: R1 = 5, R2 = 2, R4 = 1

        .vector 1, SERVICE

        LOADI R1, 5
        CMP   R1, 5             ; sets Z
        INT   1                 ; the handler changes the flags...
        JZ    KEPT              ; ...but IRET put Z back, so this is taken
        HALT

KEPT:   LOADI R4, 1
        INT   1
        HALT

SERVICE:
        INC   R2                ; count the interrupts (clears Z)
        IRET
