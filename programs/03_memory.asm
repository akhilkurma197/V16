;! title: Memory and addressing modes
;! about: Write and read memory directly, through a register, and by index.
;! expect: R2 = 500, R4 = 22, R5 = 44, [100] = 500, [0x2006] = 99

        LOADI R1, 500
        STORE R1, [100]         ; direct
        LOAD  R2, [100]

        LOADI R3, TABLE
        LOAD  R4, [R3+2]        ; indexed: second word of the table
        ADD   R3, R3, 4
        LOAD  R5, [R3]          ; register indirect: third word

        LOADI R6, 99
        STORE R6, [TABLE+6]     ; overwrite the fourth word
        HALT

        .data
TABLE:  .word 11, 22, 44, 88
