;! title: Bounce
;! about: Six balls, moved once for every third picture the display shows. Any key ends it.

        .equ KEY_DATA,   0xF802
        .equ FRAME,      0xF804
        .equ VIDEO_MODE, 0xF810
        .equ PICTURE,    0xF000
        .equ MONITOR_HERE, 0x0020

START:  LOADI R1, 0
        STORE R1, [VIDEO_MODE]
        LOADI R1, PICTURE
        LOADI R2, 0
CLEAR:  STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, PICTURE+2048
        JNZ   CLEAR

LOOP:   LOAD  R1, [FRAME]               ; wait for the third picture from the last
        LOAD  R2, [LAST]
        SUB   R2, R1, R2
        CMP   R2, 3
        JC    LOOP
        STORE R1, [LAST]
        LOADI R7, BALLS                 ; R7: the ball we are moving
BALL:   LOADI R5, 0
        CALL  PAINT                     ; take it away
        MOV   R6, R7                    ; first its x, then its y
        CALL  MOVE
        ADD   R6, R7, 4
        CALL  MOVE
        LOAD  R5, [R7+8]
        CALL  PAINT                     ; and draw it again
        ADD   R7, R7, 10
        CMP   R7, BALLS+60
        JNZ   BALL
        LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JZ    LOOP

        LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

; MOVE: the position at R6 changes by the speed after it, which turns round at the edges.
MOVE:   LOAD  R1, [R6]
        LOAD  R2, [R6+2]
        ADD   R1, R1, R2
        STORE R1, [R6]
        CMP   R1, 0
        JZ    TURN
        CMP   R1, 30
        JNZ   MOVED
TURN:   NEG   R2
        STORE R2, [R6+2]
MOVED:  RET

; PAINT: the ball at R7, two by two cells, in colour R5.
PAINT:  LOAD  R1, [R7+4]
        SHL   R1, 6
        LOAD  R2, [R7]
        SHL   R2, 1
        ADD   R1, R1, R2
        STORE R5, [R1+PICTURE]
        STORE R5, [R1+PICTURE+2]
        STORE R5, [R1+PICTURE+64]
        STORE R5, [R1+PICTURE+66]
        RET

        .data
LAST:   .word 0
BALLS:  .word  3,  1,  4,  1, 12        ; x, its speed, y, its speed, colour
        .word 20, -1,  9,  1, 10
        .word 11,  1, 25, -1, 11
        .word 27, -1, 15, -1, 14
        .word  8,  1, 18,  1, 13
        .word 16, -1, 22,  1, 15
