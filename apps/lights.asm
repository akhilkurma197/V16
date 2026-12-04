;! title: Lights
;! about: A puzzle. Space switches a light and its neighbours above, below, left and right. Turn all of them off.

        .equ KEY_DATA,   0xF802
        .equ VIDEO_MODE, 0xF810
        .equ CURSOR,     0xF812
        .equ MILLIS,     0xF820
        .equ TONE,       0xF830
        .equ LENGTH,     0xF832
        .equ RANDOM,     0xF850
        .equ PICTURE,    0xF000
        .equ PANEL,      0xFC30
        .equ MONITOR_HERE, 0x0020

; The 5 by 5 lights are the middle of a 7 by 7 grid, so every light has four neighbours in
; memory. The border is never switched and never shown.

START:  LOADI R1, 2
        STORE R1, [VIDEO_MODE]
        LOADI R1, 0
        STORE R1, [CURSOR]
        LOAD  R1, [MILLIS]
        STORE R1, [RANDOM]
        LOADI R1, 0xFC00
        LOADI R2, 0x0720
CLEAR:  STORE R2, [R1]
        ADD   R1, R1, 2
        JNZ   CLEAR

NEW:    LOADI R1, GRID
        LOADI R2, 0
NEW1:   STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, GRID+98
        JNZ   NEW1
        STORE R2, [MOVES]
        LOADI R6, 12                    ; twelve random presses, so it can always be solved
NEW2:   LOAD  R1, [RANDOM]
        MOD   R1, R1, 5
        LOAD  R2, [RANDOM]
        MOD   R2, R2, 5
        CALL  PRESS
        DEC   R6
        JNZ   NEW2
        LOADI R4, 2                     ; R4: our column, R5: our row
        LOADI R5, 2

        LOADI R1, T_TITLE
        LOADI R2, PANEL+64
        LOADI R3, 0x0E00
        CALL  SAY
        LOADI R1, T_MOVES
        LOADI R2, PANEL+192
        LOADI R3, 0x0700
        CALL  SAY
        LOADI R1, T_BLANK
        LOADI R2, PANEL+512
        CALL  SAY
        LOADI R1, T_ENTER
        LOADI R2, PANEL+832
        CALL  SAY
        LOADI R1, T_ESC
        LOADI R2, PANEL+896
        CALL  SAY

LOOP:   CALL  DRAW
        CALL  COUNT
KEY:    LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JZ    KEY
        CMP   R1, 27
        JZ    EXIT
        CMP   R1, 10
        JZ    NEW
        CMP   R1, 1
        JZ    UP
        CMP   R1, 2
        JZ    DOWN
        CMP   R1, 3
        JZ    LEFT
        CMP   R1, 4
        JZ    RIGHT
        CMP   R1, 5
        JZ    HIT
        CMP   R1, ' '
        JZ    HIT
        JMP   KEY
UP:     CMP   R5, 0
        JZ    KEY
        DEC   R5
        JMP   LOOP
DOWN:   CMP   R5, 4
        JZ    KEY
        INC   R5
        JMP   LOOP
LEFT:   CMP   R4, 0
        JZ    KEY
        DEC   R4
        JMP   LOOP
RIGHT:  CMP   R4, 4
        JZ    KEY
        INC   R4
        JMP   LOOP
HIT:    MOV   R1, R4
        MOV   R2, R5
        CALL  PRESS
        LOAD  R1, [MOVES]
        INC   R1
        STORE R1, [MOVES]
        LOADI R1, 660
        STORE R1, [TONE]
        LOADI R1, 25
        STORE R1, [LENGTH]
        LOADI R1, GRID                  ; is any light still on?
        LOADI R2, 0
ANY:    LOAD  R3, [R1]
        OR    R2, R2, R3
        ADD   R1, R1, 2
        CMP   R1, GRID+98
        JNZ   ANY
        CMP   R2, 0
        JNZ   LOOP

        CALL  DRAW                      ; solved
        CALL  COUNT
        LOADI R1, 1047
        STORE R1, [TONE]
        LOADI R1, 400
        STORE R1, [LENGTH]
        LOADI R1, T_DONE
        LOADI R2, PANEL+512
        LOADI R3, 0x0A00
        CALL  SAY
AGAIN:  LOAD  R1, [KEY_DATA]
        CMP   R1, 27
        JZ    EXIT
        CMP   R1, 10
        JZ    NEW
        JMP   AGAIN

EXIT:   LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

; PRESS: switch the light in column R1 and row R2, and its neighbours.
PRESS:  INC   R2
        MUL   R2, R2, 14
        INC   R1
        SHL   R1, 1
        ADD   R1, R1, R2
        ADD   R1, R1, GRID              ; R1: address of the light
        CALL  FLIP
        ADD   R1, R1, 2
        CALL  FLIP
        SUB   R1, R1, 4
        CALL  FLIP
        ADD   R1, R1, 16
        CALL  FLIP
        SUB   R1, R1, 28

; FLIP: switch the light at R1, unless it belongs to the border.
FLIP:   SUB   R2, R1, GRID
        SHR   R2, 1
        MOD   R3, R2, 7                 ; column, with the border
        JZ    FLIP1
        CMP   R3, 6
        JZ    FLIP1
        DIV   R3, R2, 7                 ; row, with the border
        JZ    FLIP1
        CMP   R3, 6
        JZ    FLIP1
        LOAD  R2, [R1]
        XOR   R2, R2, 1
        STORE R2, [R1]
FLIP1:  RET

; DRAW: every light is five by five cells with a gap of one. A red dot marks ours.
DRAW:   PUSH  R4
        PUSH  R5
        LOADI R1, 0                     ; R1: row of the picture
DRAW1:  LOADI R2, 0                     ; R2: column of the picture
DRAW2:  LOADI R7, 0                     ; R7: colour of this cell
        DIV   R3, R1, 6                 ; R3: row of the light it belongs to
        CMP   R3, 5
        JZ    PLOT                      ; beyond the last light
        DIV   R6, R2, 6                 ; R6: column of that light
        CMP   R6, 5
        JZ    PLOT
        MOD   R4, R1, 6                 ; R4, R5: place inside the light; 5 is the gap
        CMP   R4, 5
        JZ    PLOT
        MOD   R5, R2, 6
        CMP   R5, 5
        JZ    PLOT
        MUL   R7, R3, 7
        ADD   R7, R7, R6
        SHL   R7, 1
        LOAD  R7, [R7+GRID+16]          ; 16: one border row and one border cell
        MUL   R7, R7, 13                ; on is yellow, off is navy
        INC   R7
        SUB   R4, R4, 2                 ; the middle?
        SUB   R5, R5, 2
        OR    R4, R4, R5
        JNZ   PLOT
        LOAD  R4, [SP+2]                ; our column
        CMP   R6, R4
        JNZ   PLOT
        LOAD  R4, [SP]                  ; our row
        CMP   R3, R4
        JNZ   PLOT
        LOADI R7, 12
PLOT:   SHL   R4, R1, 6
        ADD   R4, R4, R2
        ADD   R4, R4, R2
        STORE R7, [R4+PICTURE]
        INC   R2
        CMP   R2, 32
        JNZ   DRAW2
        INC   R1
        CMP   R1, 32
        JNZ   DRAW1
        POP   R5
        POP   R4
        RET

; COUNT: show the number of moves.
COUNT:  LOAD  R1, [MOVES]
        LOADI R2, PANEL+262
        LOADI R6, 4
COUNT1: MOD   R3, R1, 10
        ADD   R3, R3, 0x0F30
        STORE R3, [R2]
        SUB   R2, R2, 2
        DIV   R1, R1, 10
        DEC   R6
        JNZ   COUNT1
        RET

SAY:    LOAD  R7, [R1]
        CMP   R7, 0
        JZ    SAY1
        OR    R7, R7, R3
        STORE R7, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   SAY
SAY1:   RET

        .data
MOVES:  .word 0
GRID:   .space 49
T_TITLE: .string "LIGHTS"
T_MOVES: .string "MOVES"
T_DONE: .string "SOLVED"
T_BLANK: .string "      "
T_ENTER: .string "ENTER   "
T_ESC:  .string "ESC END"
