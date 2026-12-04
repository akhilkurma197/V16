;! title: Snake
;! about: Steer with the arrow keys, eat the red food, and do not touch the walls or yourself.

; The picture memory is also the memory of the game: what the snake is about to run into is
; found by reading the colour of that cell. The body is a ring of cell addresses.

        .equ KEY_DATA,   0xF802
        .equ VIDEO_MODE, 0xF810
        .equ CURSOR,     0xF812
        .equ MILLIS,     0xF820
        .equ TONE,       0xF830
        .equ LENGTH,     0xF832
        .equ RANDOM,     0xF850
        .equ PICTURE,    0xF000
        .equ PANEL,      0xFC30         ; text column 24 of row 0
        .equ ROW,        64             ; bytes from one row to the next, in picture and text
        .equ MONITOR_HERE, 0x0020

        .equ EMPTY, 0                   ; colours
        .equ WALL,  1
        .equ GREEN, 2
        .equ LIME,  10
        .equ FOOD,  12
        .equ GREY,   0x0700
        .equ RED,    0x0C00
        .equ YELLOW, 0x0E00
        .equ WHITE,  0x0F00

START:  LOADI R1, 2
        STORE R1, [VIDEO_MODE]          ; picture with a text panel beside it
        LOADI R1, 0
        STORE R1, [CURSOR]
        LOAD  R1, [MILLIS]
        STORE R1, [RANDOM]              ; seeded by the moment the game was started

; ------------------------------------------------------------ a new game

NEW:    LOADI R1, PICTURE               ; clear the picture
        LOADI R2, EMPTY
CLEAR:  STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, PICTURE+2048
        JNZ   CLEAR
        LOADI R1, 0xFC00                ; and the text, up to where the address wraps to 0
        LOADI R2, GREY+' '
CLEAR2: STORE R2, [R1]
        ADD   R1, R1, 2
        JNZ   CLEAR2

        LOADI R1, 0                     ; walls: R1 along a row, R2 down a column
        LOADI R2, 0
        LOADI R3, WALL
WALLS:  STORE R3, [R1+PICTURE]
        STORE R3, [R1+PICTURE+1984]
        STORE R3, [R2+PICTURE]
        STORE R3, [R2+PICTURE+62]
        ADD   R2, R2, ROW
        ADD   R1, R1, 2
        CMP   R1, ROW
        JNZ   WALLS

        LOADI R1, PICTURE+1040          ; four cells in row 16, from column 8
        LOADI R2, 0
        LOADI R3, GREEN
BORN:   STORE R1, [R2+BODY]
        STORE R3, [R1]
        STORE R1, [HEAD]
        STORE R2, [HEAD_AT]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        CMP   R2, 8
        JNZ   BORN
        LOADI R1, 0
        STORE R1, [TAIL_AT]
        STORE R1, [SCORE]
        LOADI R1, 2
        STORE R1, [DIR]                 ; to the right
        LOADI R1, 140
        STORE R1, [DELAY]

        LOADI R1, T_SNAKE
        LOADI R2, PANEL+64
        LOADI R3, YELLOW
        CALL  SAY
        LOADI R1, T_SCORE
        LOADI R2, PANEL+192
        LOADI R3, GREY
        CALL  SAY
        LOADI R1, T_BEST
        LOADI R2, PANEL+384
        CALL  SAY
        LOADI R1, T_PAUSE
        LOADI R2, PANEL+832
        CALL  SAY
        LOADI R1, T_ESC
        LOADI R2, PANEL+896
        CALL  SAY
        CALL  NUMBERS
        CALL  FEED
        LOAD  R1, [MILLIS]
        STORE R1, [LAST]

; ------------------------------------------------------------ one move

STEP:   LOAD  R1, [MILLIS]              ; wait until it is time
        LOAD  R2, [LAST]
        SUB   R3, R1, R2
        LOAD  R4, [DELAY]
        CMP   R3, R4
        JC    STEP
        STORE R1, [LAST]

KEYS:   LOAD  R1, [KEY_DATA]            ; at most one turn for each move
        CMP   R1, 0
        JZ    MOVE
        CMP   R1, 27
        JZ    EXIT
        CMP   R1, 'p'
        JZ    PAUSE
        CMP   R1, 'P'
        JZ    PAUSE
        CMP   R1, 5
        JNC   KEYS                      ; not an arrow
        SHL   R1, 1
        LOAD  R1, [R1+TURNS-2]          ; the step this arrow stands for
        LOAD  R2, [DIR]
        CMP   R1, R2
        JZ    KEYS
        ADD   R3, R1, R2
        JZ    KEYS                      ; straight back is impossible
        STORE R1, [DIR]

MOVE:   LOAD  R1, [HEAD]
        LOAD  R2, [DIR]
        ADD   R1, R1, R2                ; R1: the cell the head enters
        LOAD  R2, [R1]
        CMP   R2, FOOD
        JZ    EAT
        LOAD  R3, [TAIL_AT]             ; the tail leaves its cell before the head moves
        LOAD  R4, [R3+BODY]
        LOADI R2, EMPTY
        STORE R2, [R4]
        ADD   R3, R3, 2
        AND   R3, R3, 2047
        STORE R3, [TAIL_AT]
        LOAD  R2, [R1]
        CMP   R2, EMPTY
        JNZ   CRASH
        CALL  ENTER
        JMP   STEP

EAT:    CALL  ENTER                     ; the tail stays, so the snake is one longer
        LOAD  R1, [SCORE]
        INC   R1
        STORE R1, [SCORE]
        LOAD  R2, [BEST]
        CMP   R1, R2
        JC    EAT1
        STORE R1, [BEST]
EAT1:   LOAD  R1, [DELAY]               ; a little faster each time
        CMP   R1, 60
        JC    EAT2
        SUB   R1, R1, 4
        STORE R1, [DELAY]
EAT2:   LOADI R1, 988
        STORE R1, [TONE]
        LOADI R1, 60
        STORE R1, [LENGTH]
        CALL  NUMBERS
        CALL  FEED
        JMP   STEP

PAUSE:  LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JZ    PAUSE
        CMP   R1, 27
        JZ    EXIT
        JMP   STEP

; ------------------------------------------------------------ the end

CRASH:  LOAD  R1, [HEAD]
        LOADI R2, FOOD
        STORE R2, [R1]
        LOADI R1, 110
        STORE R1, [TONE]
        LOADI R1, 350
        STORE R1, [LENGTH]
        LOADI R1, T_CRASH
        LOADI R2, PANEL+640
        LOADI R3, RED
        CALL  SAY
        LOADI R1, T_ENTER
        LOADI R2, PANEL+832
        LOADI R3, WHITE
        CALL  SAY
AGAIN:  LOAD  R1, [KEY_DATA]
        CMP   R1, 27
        JZ    EXIT
        CMP   R1, 10
        JZ    NEW
        CMP   R1, 5
        JZ    NEW
        JMP   AGAIN

EXIT:   LOAD  R1, [MONITOR_HERE]        ; back to the monitor, if there is one
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

; ------------------------------------------------------------ routines

; ENTER: the head moves into the cell at R1.
ENTER:  LOAD  R2, [HEAD]
        LOADI R3, GREEN
        STORE R3, [R2]
        LOADI R3, LIME
        STORE R3, [R1]
        STORE R1, [HEAD]
        LOAD  R2, [HEAD_AT]
        ADD   R2, R2, 2
        AND   R2, R2, 2047
        STORE R2, [HEAD_AT]
        STORE R1, [R2+BODY]
        RET

; FEED: put food into a random empty cell.
FEED:   LOAD  R1, [RANDOM]
        MOD   R1, R1, 30
        INC   R1                        ; row 1 to 30
        SHL   R1, 6
        LOAD  R2, [RANDOM]
        MOD   R2, R2, 30
        INC   R2                        ; column 1 to 30
        SHL   R2, 1
        ADD   R1, R1, R2
        LOAD  R2, [R1+PICTURE]
        CMP   R2, EMPTY
        JNZ   FEED
        LOADI R2, FOOD
        STORE R2, [R1+PICTURE]
        RET

; NUMBERS: show the score and the best score.
NUMBERS: LOAD R1, [SCORE]
        LOADI R2, PANEL+256
        CALL  FOUR
        LOAD  R1, [BEST]
        LOADI R2, PANEL+448

; FOUR: show R1 as four digits from address R2, in white.
FOUR:   ADD   R2, R2, 6                 ; the last digit comes first
        LOADI R4, 4
FOUR1:  MOD   R3, R1, 10
        ADD   R3, R3, WHITE+'0'
        STORE R3, [R2]
        SUB   R2, R2, 2
        DIV   R1, R1, 10
        DEC   R4
        JNZ   FOUR1
        RET

; SAY: show the text at R1 from address R2, in colour R3.
SAY:    LOAD  R4, [R1]
        CMP   R4, 0
        JZ    SAY1
        OR    R4, R4, R3
        STORE R4, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   SAY
SAY1:   RET

        .data
TURNS:  .word -ROW, ROW, -2, 2          ; up, down, left, right
DIR:    .word 0                         ; address step of the snake
HEAD:   .word 0                         ; address of its head
HEAD_AT: .word 0                        ; places in the ring
TAIL_AT: .word 0
DELAY:  .word 0                         ; milliseconds between moves
LAST:   .word 0
SCORE:  .word 0
BEST:   .word 0
T_SNAKE: .string "SNAKE"
T_SCORE: .string "SCORE"
T_BEST: .string "BEST"
T_PAUSE: .string "P PAUSE"
T_ESC:  .string "ESC END"
T_CRASH: .string "CRASHED"
T_ENTER: .string "ENTER  "
BODY:   .space 1024
