;! title: Editor
;! about: Writes short texts, up to 15 lines of 32 characters, and keeps them on the disk.
;! needs: monitor

; The text being written is the text memory of the display itself. It becomes lines with
; line ends only when it is saved.

        .equ CURSOR,     0xF812
        .equ SCREEN,     0xFC00
        .equ LAST,       0xFFC0         ; the last row holds the help line
        .equ INK,        0x0F00
        .equ BUFFER,     0x6000

START:  INT   3
        LOADI R1, T_NAME
        INT   1
        LOADI R1, NAME
        LOADI R2, 8
        INT   5
        CMP   R0, 0
        JNZ   OPEN
        RET
OPEN:   INT   3
        LOADI R1, LAST                  ; help line, up to where the address wraps to 0
        LOADI R2, T_HELP
HELP1:  LOAD  R3, [R2]
        OR    R3, R3, 0x1700
        STORE R3, [R1]
        ADD   R2, R2, 2
        ADD   R1, R1, 2
        JNZ   HELP1

        LOADI R1, NAME                  ; put an existing text on the screen
        LOADI R2, BUFFER
        LOADI R3, 512
        INT   6
        LOADI R7, SCREEN                ; R7: address of the cell we are on
        CMP   R0, 0xFFFF
        JZ    KEYS
SHOW:   CMP   R0, 0
        JZ    SHOWN
        LOAD  R1, [R2]
        ADD   R2, R2, 2
        DEC   R0
        CMP   R1, 10
        JZ    SHOW1
        OR    R1, R1, INK
        STORE R1, [R7]
        ADD   R7, R7, 2
        JMP   SHOW2
SHOW1:  ADD   R7, R7, 64
        AND   R7, R7, 0xFFC0
SHOW2:  CMP   R7, LAST
        JC    SHOW
SHOWN:  LOADI R7, SCREEN

; ------------------------------------------------------------ editing

KEYS:   SUB   R1, R7, SCREEN            ; put the cursor on this cell
        SHR   R1, 1
        OR    R1, R1, 0x8000
        STORE R1, [CURSOR]
        INT   4
        CMP   R0, 27
        JZ    DONE
        CMP   R0, 10
        JZ    RETURN
        CMP   R0, 8
        JZ    BACK
        CMP   R0, 1
        JZ    UP
        CMP   R0, 2
        JZ    DOWN
        CMP   R0, 3
        JZ    LEFT
        CMP   R0, 4
        JZ    RIGHT
        CMP   R0, ' '
        JC    KEYS

        OR    R2, R7, 62                ; make room: the rest of the line moves right
ROOM:   CMP   R2, R7
        JZ    PUT
        LOAD  R1, [R2-2]
        STORE R1, [R2]
        SUB   R2, R2, 2
        JMP   ROOM
PUT:    OR    R0, R0, INK
        STORE R0, [R7]
RIGHT:  CMP   R7, LAST-2
        JZ    KEYS
        ADD   R7, R7, 2
        JMP   KEYS
LEFT:   CMP   R7, SCREEN
        JZ    KEYS
        SUB   R7, R7, 2
        JMP   KEYS
UP:     CMP   R7, SCREEN+64
        JC    KEYS
        SUB   R7, R7, 64
        JMP   KEYS
RETURN: AND   R7, R7, 0xFFC0
DOWN:   CMP   R7, LAST-64
        JNC   KEYS
        ADD   R7, R7, 64
        JMP   KEYS

BACK:   AND   R1, R7, 63                ; erase to the left, inside this line
        JZ    LEFT
        SUB   R7, R7, 2
        MOV   R2, R7
        OR    R3, R7, 62
BACK1:  CMP   R2, R3
        JZ    BACK2
        LOAD  R1, [R2+2]
        STORE R1, [R2]
        ADD   R2, R2, 2
        JMP   BACK1
BACK2:  LOADI R1, INK+' '
        STORE R1, [R2]
        JMP   KEYS

; ------------------------------------------------------------ saving

DONE:   LOADI R1, T_SAVE
        LOADI R2, LAST
ASK:    LOAD  R3, [R1]
        OR    R3, R3, 0x4F00
        STORE R3, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JNZ   ASK
        INT   4
        CMP   R0, 'n'
        JZ    LEAVE
        CMP   R0, 'N'
        JZ    LEAVE

        LOADI R2, BUFFER                ; R2: next place in the file
        LOADI R6, BUFFER                ; R6: end of the last line that is not empty
        LOADI R7, SCREEN                ; R7: next cell of the screen
ROW:    MOV   R4, R2                    ; R4: where this line starts in the file
        MOV   R5, R2                    ; R5: end of its last character
        LOADI R3, 32
CELL:   LOAD  R1, [R7]
        AND   R1, R1, 255
        STORE R1, [R2]
        ADD   R2, R2, 2
        CMP   R1, ' '
        JZ    CELL1
        MOV   R5, R2
CELL1:  ADD   R7, R7, 2
        DEC   R3
        JNZ   CELL
        MOV   R2, R5                    ; spaces at the end are not kept
        LOADI R1, 10
        STORE R1, [R2]
        ADD   R2, R2, 2
        CMP   R4, R5
        JZ    ROW1
        MOV   R6, R2
ROW1:   CMP   R7, LAST
        JNZ   ROW
        LOADI R1, NAME
        LOADI R2, BUFFER
        SUB   R3, R6, R2
        SHR   R3, 1
        INT   7
        INT   3
        CMP   R0, 0
        JZ    BYE
        LOADI R1, T_FULL
        INT   1
BYE:    RET
LEAVE:  INT   3
        RET

        .data
NAME:   .space 9
T_NAME: .string "EDITOR\n\nWHICH TEXT? "
T_HELP: .string "ARROWS MOVE             ESC ENDS"
T_SAVE: .string "SAVE IT? Y OR N                 "
T_FULL: .string "IT COULD NOT BE SAVED\n"
