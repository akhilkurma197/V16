;! title: Bubble sort
;! about: Sort eight numbers in memory. Open the memory view at 0x2000 to watch them move.
;! expect: [0x2000] = 3, [0x2002] = 8, [0x2004] = 15, [0x2006] = 16, [0x2008] = 23, [0x200A] = 42, [0x200C] = 77, [0x200E] = 91

        .equ  COUNT, 8

        LOADI R1, COUNT-1       ; comparisons in this pass
PASS:   LOADI R2, LIST
        MOV   R3, R1
NEXT:   LOAD  R4, [R2]
        LOAD  R5, [R2+2]
        CMP   R5, R4
        JNC   ORDERED           ; R5 >= R4
        STORE R5, [R2]
        STORE R4, [R2+2]
ORDERED:
        ADD   R2, 2
        DEC   R3
        JNZ   NEXT
        DEC   R1
        JNZ   PASS
        HALT

        .data
LIST:   .word 42, 8, 91, 23, 3, 77, 16, 15
