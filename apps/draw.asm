;! title: Draw
;! about: Arrow keys move, Space puts the pen down or up, 0 to 9 and A to F choose a colour. S saves the picture on the disk.

        .equ KEY_DATA,   0xF802
        .equ FRAME,      0xF804
        .equ VIDEO_MODE, 0xF810
        .equ CURSOR,     0xF812
        .equ TONE,       0xF830
        .equ LENGTH,     0xF832
        .equ PICTURE,    0xF000
        .equ PANEL,      0xFC30
        .equ MONITOR_HERE, 0x0020

START:  LOADI R1, 2
        STORE R1, [VIDEO_MODE]
        LOADI R1, 0
        STORE R1, [CURSOR]
        LOADI R1, 0xFC00
        LOADI R2, 0x0720
CLEAR:  STORE R2, [R1]
        ADD   R1, R1, 2
        JNZ   CLEAR
        LOADI R1, T_HELP                ; nine words for each row: eight characters and a 0
        LOADI R2, PANEL+64
HELP1:  LOADI R4, 8
HELP2:  LOAD  R3, [R1]
        OR    R3, R3, 0x0700
        STORE R3, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        DEC   R4
        JNZ   HELP2
        ADD   R1, R1, 2
        ADD   R2, R2, 48
        CMP   R1, T_END
        JNZ   HELP1
        CALL  WIPE
        LOADI R7, PICTURE+1056          ; R7: address of the cell we are on
        LOADI R6, 15                    ; R6: colour of the pen
        LOADI R5, 0                     ; R5: 1 while the pen is down

; ------------------------------------------------------------ main loop

LOOP:   SHL   R1, R6, 12                ; show the colour of the pen
        OR    R1, R1, ' '
        STORE R1, [PANEL+960]
        STORE R1, [PANEL+962]
        LOADI R1, 0x0720                ; and a D while it is down
        CMP   R5, 0
        JZ    UPPEN
        LOADI R1, 0x0F44
UPPEN:  STORE R1, [PANEL+966]

        LOAD  R1, [R7]                  ; the cell under the pen blinks; its real colour waits in UNDER
        STORE R1, [UNDER]
BLINK:  LOAD  R2, [FRAME]
        AND   R2, R2, 16
        LOAD  R1, [UNDER]
        JNZ   BLINK1
        XOR   R1, R1, 15
BLINK1: STORE R1, [R7]
        LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JZ    BLINK
        LOAD  R2, [UNDER]
        STORE R2, [R7]

        CMP   R1, 27
        JZ    EXIT
        CMP   R1, 5
        JC    ARROW
        JZ    PEN
        CMP   R1, ' '
        JZ    PEN
        CMP   R1, 'a'                   ; small letters count as capitals
        JC    UPPER
        SUB   R1, R1, 32
UPPER:  CMP   R1, 'S'
        JZ    SAVE
        CMP   R1, 'L'
        JZ    FETCH
        CMP   R1, 'X'
        JZ    ERASE
        SUB   R1, R1, '0'               ; 0 to 9 and A to F choose a colour
        JC    LOOP
        CMP   R1, 10
        JC    COLOUR
        SUB   R1, R1, 7
        CMP   R1, 10
        JC    LOOP
        CMP   R1, 16
        JNC   LOOP
COLOUR: MOV   R6, R1
        JMP   DOT

ARROW:  CMP   R1, 1
        JZ    UP
        CMP   R1, 2
        JZ    DOWN
        CMP   R1, 3
        JZ    LEFT
        AND   R1, R7, 63                ; right
        CMP   R1, 62
        JZ    LOOP
        ADD   R7, R7, 2
        JMP   DOT
LEFT:   AND   R1, R7, 63
        JZ    LOOP
        SUB   R7, R7, 2
        JMP   DOT
UP:     CMP   R7, PICTURE+64
        JC    LOOP
        SUB   R7, R7, 64
        JMP   DOT
DOWN:   CMP   R7, PICTURE+1984
        JNC   LOOP
        ADD   R7, R7, 64
        JMP   DOT

PEN:    XOR   R5, R5, 1
DOT:    CMP   R5, 0
        JZ    LOOP
        STORE R6, [R7]
        JMP   LOOP

ERASE:  CALL  WIPE
        JMP   LOOP

; ------------------------------------------------------------ files, through the monitor

SAVE:   LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   LOOP
        LOADI R1, T_FILE
        LOADI R2, PICTURE
        LOADI R3, 1024
        INT   7
        JMP   BEEP

FETCH:  LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   LOOP
        LOADI R1, T_FILE
        LOADI R2, PICTURE
        LOADI R3, 1024
        INT   6
BEEP:   LOADI R1, 660                   ; a high note if it worked, a low one if not
        CMP   R0, 0xFFFF
        JNZ   BEEP1
        LOADI R1, 130
BEEP1:  STORE R1, [TONE]
        LOADI R1, 80
        STORE R1, [LENGTH]
        JMP   LOOP

EXIT:   LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

WIPE:   LOADI R1, PICTURE
        LOADI R2, 0
WIPE1:  STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, PICTURE+2048
        JNZ   WIPE1
        RET

        .data
UNDER:  .word 0
T_FILE: .string "PICTURE"
T_HELP: .string "DRAW    "
        .string "        "
        .string "ARROWS  "
        .string "   MOVE "
        .string "SPACE   "
        .string "   PEN  "
        .string "0-9 A-F "
        .string "  COLOUR"
        .string "X CLEAR "
        .string "S SAVE  "
        .string "L LOAD  "
        .string "ESC END "
        .string "        "
        .string "PEN     "
T_END:  .word 0
