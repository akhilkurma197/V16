;! title: Performance: matrix by rows
;! about: Sum an 16 x 16 matrix in memory order. Compare the cache misses with the column version.
;! expect: R0 = 32640

        .equ  SIZE, 16          ; 16 x 16 matrix, 32 bytes per row

        LOADI R1, MATRIX        ; fill the matrix with 0, 1, 2 ... 255
        LOADI R2, 0
FILL:   STORE R2, [R1]
        ADD   R1, 2
        INC   R2
        CMP   R2, 256
        JNZ   FILL

        LOADI R0, 0             ; sum
        LOADI R3, 0             ; outer counter
OUTER:  MUL   R1, R3, 32        ; start of this pass
        ADD   R1, R1, MATRIX
        LOADI R4, 0             ; inner counter
INNER:  LOAD  R5, [R1]
        ADD   R0, R5
        ADD   R1, 2            ; next word: usually in the same cache line
        INC   R4
        CMP   R4, SIZE
        JNZ   INNER
        INC   R3
        CMP   R3, SIZE
        JNZ   OUTER
        HALT

        .data
MATRIX: .space 256
