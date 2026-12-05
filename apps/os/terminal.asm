;! title: Terminal
;! about: The command interpreter: line editing, history, completion, files and programs
;! folder: /SYSTEM/BIN
;! icon: terminal
;! keys: Tab completes, Up and Down bring back commands, Page Up shows what has scrolled away

; Everything a person sees in the terminal happens here, in V16 instructions: the cursor, the history,
; the completion and every command. INT 15 calls the kernel: R0 = service, R1 to R3 = its values, and
; only R0 changes.

        .equ FRAMES,     0xF804
        .equ HOURS,      0xF826
        .equ MINUTES,    0xF828
        .equ SECONDS,    0xF82A
        .equ DAY,        0xF82C
        .equ DEVICES,    0xF872
        .equ CYCLES_LOW, 0xF878
        .equ CYCLES_HIGH,0xF87A
        .equ MOUSE_EVENT,0xF888
        .equ SHOW_ROW,   0xF892

        .equ EXIT,       0
        .equ PUTC,       1
        .equ PUTS,       2
        .equ PUTN,       3
        .equ CLS,        4
        .equ INK,        5
        .equ GOTO,       6
        .equ KEY,        7
        .equ WAITKEY,    8
        .equ WHERE,      9
        .equ FRAME,      10
        .equ OPEN,       11
        .equ READ,       12
        .equ WRITE,      13
        .equ CLOSE,      14
        .equ STAT,       15
        .equ ENTRY,      16
        .equ DELETE,     17
        .equ MKDIR,      18
        .equ RENAME,     19
        .equ CHDIR,      20
        .equ FOLDER,     21
        .equ PATH,       22
        .equ RUN,        23
        .equ ARG,        24
        .equ KILL,       25
        .equ FREE,       26
        .equ PROCS,      27
        .equ TERMINAL,   28
        .equ NOTES,      29

        .equ MOST,       120            ; characters in a command
        .equ HSIZE,      4000           ; words for the history
        .equ DMOST,      1000           ; words for aliases and variables
        .equ PLAIN,      0x07
        .equ BRIGHT,     0x0F
        .equ ACCENT,     0x0B
        .equ DIM,        0x08
        .equ ERROR,      0x0C
        .equ INVERSE,    0x70

; ============================================================ start

        LOADI R0, TERMINAL              ; keep what scrolls off the screen
        INT   15
        LOADI R1, PLAIN
        CALL  COLOUR
        LOADI R0, CLS
        INT   15
        CALL  HLOAD
        CALL  DLOAD
        LOADI R1, LINE
        LOADI R0, ARG
        INT   15
        CMP   R0, 0
        JNZ   FIRST                     ; started with something to do
        LOADI R1, T_HELLO
        CALL  PRINT
        JMP   MAIN
FIRST:  CALL  SAYPROMPT
        LOADI R1, LINE
        CALL  PRINT
        CALL  NEWLINE
        CALL  EXECUTE
MAIN:   CALL  READLINE
        CALL  EXPAND                    ; !! and !n
        CALL  HADD
        CALL  EXECUTE
        JMP   MAIN

; ============================================================ small things

PRINT:  LOADI R0, PUTS                  ; text at R1
        INT   15
        RET
NEWLINE: PUSH R1
        LOADI R1, 10
        CALL  CHAR
        POP   R1
        RET
SPACE:  PUSH  R1
        LOADI R1, ' '
        CALL  CHAR
        POP   R1
        RET
CHAR:   LOADI R0, PUTC
        INT   15
        RET
NUMBER: LOADI R0, PUTN
        INT   15
        RET
COLOUR: LOADI R0, INK
        INT   15
        RET
; SAY: text R1 in colour R2, then back to the plain one.
SAY:    PUSH  R1
        MOV   R1, R2
        CALL  COLOUR
        POP   R1
        CALL  PRINT
        PUSH  R1
        LOADI R1, PLAIN
        CALL  COLOUR
        POP   R1
        RET
; WRONG: an error message, and the caller's command ends.
WRONG:  LOADI R2, ERROR
        CALL  SAY
        JMP   NEWLINE
; HEX4: R1 as four hexadecimal digits.
HEX4:   PUSH  R1
        PUSH  R2
        PUSH  R3
        MOV   R2, R1
        LOADI R3, 4
HEX1:   SHR   R1, R2, 12
        SHL   R2, 4
        CMP   R1, 10
        JC    HEX2
        ADD   R1, R1, 7
HEX2:   ADD   R1, R1, '0'
        CALL  CHAR
        DEC   R3
        JNZ   HEX1
        POP   R3
        POP   R2
        POP   R1
        RET
; COLUMN: spaces up to column R1.
COLUMN: PUSH  R2
        PUSH  R1
        LOADI R0, WHERE
        INT   15
        AND   R2, R0, 255
        POP   R1
COL1:   CMP   R2, R1
        JNC   COL2
        CALL  SPACE
        INC   R2
        JMP   COL1
COL2:   POP   R2
        RET
; RIGHT: number R1, right-aligned in R2 places.
RIGHT:  PUSH  R2
        PUSH  R3
        PUSH  R4
        LOADI R3, 1
        MOV   R4, R1
RGT1:   DIV   R4, R4, 10
        JZ    RGT2
        INC   R3
        JMP   RGT1
RGT2:   CMP   R3, R2
        JNC   RGT3
        CALL  SPACE
        INC   R3
        JMP   RGT2
RGT3:   CALL  NUMBER
        POP   R4
        POP   R3
        POP   R2
        RET
; TWO: number R1 with two digits.
TWO:    PUSH  R1
        PUSH  R1
        DIV   R1, R1, 10
        ADD   R1, R1, '0'
        CALL  CHAR
        POP   R1
        MOD   R1, R1, 10
        ADD   R1, R1, '0'
        CALL  CHAR
        POP   R1
        RET
; LENGTHOF: R0 = length of the text at R1.
LENGTHOF: PUSH R1
        PUSH  R2
        LOADI R0, 0
LEN1:   LOAD  R2, [R1]
        CMP   R2, 0
        JZ    LEN2
        INC   R0
        ADD   R1, R1, 2
        JMP   LEN1
LEN2:   POP   R2
        POP   R1
        RET
; COPYTO: text R1 to R2. R2 = address of its final 0.
COPYTO: PUSH  R1
        PUSH  R3
CPY1:   LOAD  R3, [R1]
        STORE R3, [R2]
        CMP   R3, 0
        JZ    CPY2
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   CPY1
CPY2:   POP   R3
        POP   R1
        RET
; UPPER: R0 = capital letter for R0.
UPPER:  CMP   R0, 'a'
        JC    UPP1
        CMP   R0, 'z'+1
        JNC   UPP1
        SUB   R0, R0, 32
UPP1:   RET
; DECIMAL: R0 = number at R1, and C is set if there is none. R1 goes behind it.
DECIMAL: PUSH R2
        PUSH  R3
        LOADI R0, 0
        LOAD  R2, [R1]
        SUB   R3, R2, '0'
        CMP   R3, 10
        JNC   DEC9
DEC1:   MUL   R0, R0, 10
        ADD   R0, R0, R3
        ADD   R1, R1, 2
        LOAD  R2, [R1]
        SUB   R3, R2, '0'
        CMP   R3, 10
        JC    DEC1
        POP   R3
        POP   R2
        CMP   R0, 0                     ; clears C
        RET
DEC9:   POP   R3
        POP   R2
        PUSH  R0
        LOADI R0, 0
        CMP   R0, 1                     ; sets C
        POP   R0
        RET

; ============================================================ the line editor

SAYPROMPT: LOADI R1, ACCENT
        CALL  COLOUR
        LOADI R0, FOLDER
        INT   15
        MOV   R1, R0
        LOADI R2, WORK
        LOADI R0, PATH
        INT   15
        LOADI R1, WORK
        CALL  PRINT
        LOADI R1, '>'
        CALL  CHAR
        LOADI R1, PLAIN
        CALL  COLOUR
        JMP   SPACE

READLINE: CALL SAYPROMPT
        LOADI R0, 0
        STORE R0, [LINE]
        STORE R0, [LEN]
        STORE R0, [CUR]
        STORE R0, [OLDLEN]
        LOAD  R0, [HCOUNT]
        STORE R0, [HPOS]
        CALL  HERE
EDIT:   CALL  DRAW
        CALL  GETK
        LOADI R2, KEYS                  ; find the key in the table
EDIT1:  LOAD  R1, [R2]
        CMP   R1, 0
        JZ    TYPED
        CMP   R1, R0
        JZ    EDIT2
        ADD   R2, R2, 4
        JMP   EDIT1
EDIT2:  LOADI R1, EDIT
        PUSH  R1
        LOAD  R1, [R2+2]
        PUSH  R1
        RET
TYPED:  CMP   R0, ' '
        JC    EDIT
        CMP   R0, 127
        JNC   EDIT
        CALL  INSERT
        JMP   EDIT

; HERE: the line starts at this place of the screen.
HERE:   LOADI R0, WHERE
        INT   15
        AND   R1, R0, 255
        STORE R1, [SX]
        SHR   R1, R0, 8
        STORE R1, [SY]
        RET

; GETK: R0 = next key. Meanwhile the cursor blinks and the wheel of the mouse scrolls.
GETK:   LOADI R0, 0
        STORE R0, [BLINK]
GETK1:  LOADI R0, KEY
        INT   15
        CMP   R0, 0
        JNZ   GETK5
        LOAD  R1, [MOUSE_EVENT]
        AND   R1, R1, 255
        CMP   R1, 3
        JNZ   GETK2
        LOADI R1, 24
        CALL  OLDER
GETK2:  CMP   R1, 4
        JNZ   GETK3
        LOADI R1, 24
        CALL  NEWER
GETK3:  LOADI R0, FRAME
        INT   15
        LOAD  R1, [BLINK]
        INC   R1
        STORE R1, [BLINK]
        AND   R1, R1, 31
        JNZ   GETK1
        LOAD  R1, [BLINK]
        AND   R1, R1, 32
        JNZ   GETK4
        CALL  DRAW
        JMP   GETK1
GETK4:  LOADI R1, 1
        STORE R1, [HIDDEN]
        CALL  DRAW
        LOADI R1, 0
        STORE R1, [HIDDEN]
        JMP   GETK1
GETK5:  CMP   R0, 11
        JZ    GETK6
        CMP   R0, 12
        JZ    GETK7
        PUSH  R0
        LOADI R1, 192                   ; any other key shows the newest lines again
        STORE R1, [SHOW_ROW]
        POP   R0
        RET
GETK6:  LOADI R1, 96
        CALL  OLDER
        JMP   GETK1
GETK7:  LOADI R1, 96
        CALL  NEWER
        JMP   GETK1
OLDER:  LOAD  R2, [SHOW_ROW]
        CMP   R2, R1
        JC    OLD1
        SUB   R2, R2, R1
        STORE R2, [SHOW_ROW]
OLD1:   LOADI R1, 0
        RET
NEWER:  LOAD  R2, [SHOW_ROW]
        ADD   R2, R2, R1
        CMP   R2, 193
        JC    NEW1
        LOADI R2, 192
NEW1:   STORE R2, [SHOW_ROW]
        RET

; DRAW: the line and its cursor, from the place where it starts.
DRAW:   LOAD  R1, [SX]                  ; does its end fit on the screen?
        LOAD  R2, [LEN]
        ADD   R1, R1, R2
        DIV   R1, R1, 42
        LOAD  R2, [SY]
        ADD   R1, R1, R2
        CMP   R1, 24
        JC    DRAW1
        LOADI R1, 0
        LOADI R2, 23
        LOADI R0, GOTO
        INT   15
        CALL  NEWLINE
        LOAD  R2, [SY]
        DEC   R2
        STORE R2, [SY]
        JMP   DRAW
DRAW1:  LOAD  R1, [SX]
        LOADI R0, GOTO
        INT   15
        LOADI R3, 0                     ; R3: which character, R4: where
        LOADI R4, LINE
        LOAD  R5, [LEN]
        LOAD  R6, [OLDLEN]
        CMP   R6, R5
        JNC   DRAW2
        MOV   R6, R5
DRAW2:  LOAD  R1, [CUR]
        CMP   R1, R3
        JNZ   DRAW3
        LOAD  R1, [HIDDEN]
        CMP   R1, 0
        JNZ   DRAW3
        LOADI R1, INVERSE
        CALL  COLOUR
DRAW3:  LOADI R1, ' '
        CMP   R3, R5
        JNC   DRAW4
        LOAD  R1, [R4]
DRAW4:  CALL  CHAR
        LOADI R1, PLAIN
        CALL  COLOUR
        ADD   R4, R4, 2
        INC   R3
        CMP   R6, R3
        JNC   DRAW2
        STORE R5, [OLDLEN]
        RET

; LEAVELINE: draw it without its cursor and go to the next line.
LEAVELINE: LOAD R1, [CUR]
        PUSH  R1
        LOADI R1, 0xFFFF
        STORE R1, [CUR]
        CALL  DRAW
        POP   R1
        STORE R1, [CUR]
        LOAD  R1, [SX]
        LOAD  R2, [LEN]
        ADD   R1, R1, R2
        DIV   R2, R1, 42
        MOD   R1, R1, 42
        LOAD  R3, [SY]
        ADD   R2, R2, R3
        LOADI R0, GOTO
        INT   15
        JMP   NEWLINE

; INSERT: character R0 at the cursor.
INSERT: LOAD  R3, [LEN]
        CMP   R3, MOST
        JNC   INS3
        LOAD  R1, [CUR]
        SUB   R4, R3, R1                ; so many go one place to the right, and the final 0
        INC   R4
        SHL   R2, R3, 1
        ADD   R2, R2, LINE
INS1:   LOAD  R5, [R2]
        STORE R5, [R2+2]
        SUB   R2, R2, 2
        DEC   R4
        JNZ   INS1
        STORE R0, [R2+2]
        INC   R3
        STORE R3, [LEN]
        INC   R1
        STORE R1, [CUR]
INS3:   RET

K_BACK: LOAD  R1, [CUR]
        CMP   R1, 0
        JZ    INS3
        DEC   R1
        STORE R1, [CUR]
K_DEL:  LOAD  R1, [CUR]
        LOAD  R3, [LEN]
        CMP   R1, R3
        JZ    INS3
        DEC   R3
        STORE R3, [LEN]
        SHL   R1, 1
        ADD   R1, R1, LINE
KDEL1:  LOAD  R2, [R1+2]
        STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R2, 0
        JNZ   KDEL1
        RET
K_LEFT: LOAD  R1, [CUR]
        CMP   R1, 0
        JZ    INS3
        DEC   R1
        STORE R1, [CUR]
        RET
K_RIGHT: LOAD R1, [CUR]
        LOAD  R2, [LEN]
        CMP   R1, R2
        JZ    INS3
        INC   R1
        STORE R1, [CUR]
        RET
K_HOME: LOADI R1, 0
        STORE R1, [CUR]
        RET
K_END:  LOAD  R1, [LEN]
        STORE R1, [CUR]
        RET
K_ERASE: LOADI R1, 0                    ; Ctrl+U: an empty line
        STORE R1, [LINE]
        STORE R1, [LEN]
        STORE R1, [CUR]
        RET
K_KILLR: LOAD R1, [CUR]                 ; Ctrl+K: nothing after the cursor
        STORE R1, [LEN]
        SHL   R1, 1
        LOADI R2, 0
        STORE R2, [R1+LINE]
        RET
K_ENTER: CALL LEAVELINE
        POP   R1                        ; not back to EDIT: READLINE is finished
        RET
K_CTRLC: CALL K_END                     ; Ctrl+C: forget this line
        CALL  LEAVELINE
        LOADI R1, T_CTRLC
        LOADI R2, DIM
        CALL  SAY
        POP   R1
        JMP   READLINE
K_CTRLL: LOADI R0, CLS
        INT   15
        CALL  SAYPROMPT
        LOADI R1, 0
        STORE R1, [OLDLEN]
        JMP   HERE

; SETLINE: the line becomes the text at R1.
SETLINE: LOADI R2, LINE
        CALL  COPYTO
        SUB   R2, R2, LINE
        SHR   R2, 1
        STORE R2, [LEN]
        STORE R2, [CUR]
        RET

; ============================================================ history

; HBUF holds HCOUNT commands, oldest first, each with a final 0. HEND is the address after the last.

; HFIND: R1 = address of command number R1.
HFIND:  PUSH  R2
        PUSH  R3
        LOADI R2, HBUF
HFN1:   CMP   R1, 0
        JZ    HFN3
HFN2:   LOAD  R3, [R2]
        ADD   R2, R2, 2
        CMP   R3, 0
        JNZ   HFN2
        DEC   R1
        JMP   HFN1
HFN3:   MOV   R1, R2
        POP   R3
        POP   R2
        RET

K_UP:   LOAD  R1, [HPOS]
        CMP   R1, 0
        JZ    INS3
        LOAD  R2, [HCOUNT]
        CMP   R1, R2
        JNZ   KUP1
        PUSH  R1                        ; what was typed so far comes back with Down
        LOADI R1, LINE
        LOADI R2, PARTIAL
        CALL  COPYTO
        POP   R1
KUP1:   DEC   R1
        STORE R1, [HPOS]
        CALL  HFIND
        JMP   SETLINE
K_DOWN: LOAD  R1, [HPOS]
        LOAD  R2, [HCOUNT]
        CMP   R1, R2
        JZ    INS3
        INC   R1
        STORE R1, [HPOS]
        CMP   R1, R2
        JZ    KDN1
        CALL  HFIND
        JMP   SETLINE
KDN1:   LOADI R1, PARTIAL
        JMP   SETLINE

; Ctrl+R: the next older command that contains what was typed.
K_SEARCH: LOAD R1, [HPOS]
        LOAD  R2, [HCOUNT]
        CMP   R1, R2
        JNZ   KSE1
        PUSH  R1
        LOADI R1, LINE
        LOADI R2, PARTIAL
        CALL  COPYTO
        POP   R1
KSE1:   CMP   R1, 0
        JZ    INS3
        DEC   R1
        PUSH  R1
        CALL  HFIND
        MOV   R2, R1                    ; R2: the command
KSE2:   MOV   R3, R2                    ; does it contain PARTIAL at R2?
        LOADI R4, PARTIAL
KSE3:   LOAD  R0, [R4]
        CMP   R0, 0
        JZ    KSE5
        CALL  UPPER
        MOV   R5, R0
        LOAD  R0, [R3]
        CALL  UPPER
        CMP   R0, R5
        JNZ   KSE4
        ADD   R3, R3, 2
        ADD   R4, R4, 2
        JMP   KSE3
KSE4:   LOAD  R0, [R2]
        ADD   R2, R2, 2
        CMP   R0, 0
        JNZ   KSE2
        POP   R1
        JMP   KSE1
KSE5:   POP   R1
        STORE R1, [HPOS]
        CALL  HFIND
        JMP   SETLINE

; HDROP: forget the oldest command.
HDROP:  PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        LOADI R1, 1
        CALL  HFIND
        LOADI R2, HBUF
        LOAD  R3, [HEND]
HDR1:   CMP   R1, R3
        JZ    HDR2
        LOAD  R4, [R1]
        STORE R4, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   HDR1
HDR2:   STORE R2, [HEND]
        LOAD  R1, [HCOUNT]
        DEC   R1
        STORE R1, [HCOUNT]
        POP   R4
        POP   R3
        POP   R2
        POP   R1
        RET

; HADD: remember LINE, unless it is empty or the same as the last one. Then save the history.
HADD:   CALL  HPUT
        CMP   R0, 0
        JZ    HAD9
        CALL  HSAVE
HAD9:   RET
HPUT:   LOADI R1, LINE
HPT0:   LOAD  R2, [R1]
        CMP   R2, 0
        JZ    HPT8
        ADD   R1, R1, 2
        CMP   R2, ' '
        JZ    HPT0
        LOAD  R1, [HCOUNT]
        CMP   R1, 0
        JZ    HPT3
        DEC   R1
        CALL  HFIND
        LOADI R2, LINE
HPT1:   LOAD  R3, [R1]
        LOAD  R4, [R2]
        CMP   R3, R4
        JNZ   HPT3
        CMP   R3, 0
        JZ    HPT8
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   HPT1
HPT3:   LOADI R1, LINE
        CALL  LENGTHOF
        INC   R0
        SHL   R5, R0, 1                 ; R5: bytes needed
HPT4:   LOAD  R1, [HCOUNT]              ; make room
        CMP   R1, 0
        JZ    HPT7
        LOAD  R2, [HMAX]
        CMP   R1, R2
        JNC   HPT6
        LOAD  R1, [HEND]
        ADD   R1, R1, R5
        CMP   R1, HBUF+HSIZE+HSIZE+1
        JC    HPT7
HPT6:   CALL  HDROP
        JMP   HPT4
HPT7:   LOAD  R2, [HMAX]
        CMP   R2, 0
        JZ    HPT8
        LOADI R1, LINE
        LOAD  R2, [HEND]
        CALL  COPYTO
        ADD   R2, R2, 2
        STORE R2, [HEND]
        LOAD  R1, [HCOUNT]
        INC   R1
        STORE R1, [HCOUNT]
        LOADI R0, 1
        RET
HPT8:   LOADI R0, 0
        RET

; The history file: the maximum, then one command on each line.
HSAVE:  LOADI R1, T_HISTORY
        LOADI R2, 1
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    HSV9
        MOV   R1, R0
        LOAD  R2, [HMAX]                ; three digits and a new line
        DIV   R3, R2, 100
        MOD   R3, R3, 10
        ADD   R3, R3, '0'
        STORE R3, [WORK]
        DIV   R3, R2, 10
        MOD   R3, R3, 10
        ADD   R3, R3, '0'
        STORE R3, [WORK+2]
        MOD   R3, R2, 10
        ADD   R3, R3, '0'
        STORE R3, [WORK+4]
        LOADI R3, 10
        STORE R3, [WORK+6]
        LOADI R2, WORK
        LOADI R3, 4
        LOADI R0, WRITE
        INT   15
        LOADI R5, 10
        CALL  HSWAP                     ; 0 becomes a new line, only for the file
        LOADI R2, HBUF
        LOAD  R3, [HEND]
        SUB   R3, R3, R2
        SHR   R3, 1
        LOADI R0, WRITE
        INT   15
        LOADI R0, CLOSE
        INT   15
        LOADI R5, 0
        CALL  HSWAP
HSV9:   RET
; HSWAP: 0 to R5, or 10 to R5 if R5 is 0.
HSWAP:  LOADI R2, HBUF
        LOADI R4, 10
        SUB   R4, R4, R5
        LOAD  R3, [HEND]
HSW1:   CMP   R2, R3
        JZ    HSV9
        LOAD  R0, [R2]
        CMP   R0, R4
        JNZ   HSW2
        STORE R5, [R2]
HSW2:   ADD   R2, R2, 2
        JMP   HSW1

HLOAD:  LOADI R1, T_HISTORY
        LOADI R2, 0
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    HSV9
        MOV   R1, R0
        LOADI R2, WORK
        LOADI R3, 4
        LOADI R0, READ
        INT   15
        PUSH  R1
        LOADI R1, WORK
        CALL  DECIMAL
        POP   R1
        JC    HLD1
        CMP   R0, 101
        JNC   HLD1
        STORE R0, [HMAX]
HLD1:   LOADI R2, HBUF
        LOADI R3, HSIZE
        LOADI R0, READ
        INT   15
        SHL   R0, 1
        ADD   R0, R0, HBUF
        STORE R0, [HEND]
        LOADI R0, CLOSE
        INT   15
        LOADI R5, 0
        CALL  HSWAP
        LOADI R2, HBUF                  ; count them, and leave out a last one without an end
        LOAD  R3, [HEND]
        LOADI R4, 0
        MOV   R5, R2
HLD2:   CMP   R2, R3
        JZ    HLD3
        LOAD  R0, [R2]
        ADD   R2, R2, 2
        CMP   R0, 0
        JNZ   HLD2
        INC   R4
        MOV   R5, R2
        JMP   HLD2
HLD3:   STORE R4, [HCOUNT]
        STORE R5, [HEND]
        RET

; EXPAND: !! is the last command, !n is command n.
EXPAND: LOAD  R0, [LINE]
        CMP   R0, '!'
        JNZ   HSV9
        LOAD  R0, [LINE+2]
        LOAD  R2, [HCOUNT]
        CMP   R0, '!'
        JZ    EXP1
        LOADI R1, LINE+2
        CALL  DECIMAL
        JC    HSV9
        CMP   R0, 0
        JZ    EXP2
        CMP   R2, R0
        JC    EXP2
        MOV   R2, R0
EXP1:   CMP   R2, 0
        JZ    EXP2
        SUB   R1, R2, 1
        CALL  HFIND
        CALL  SETLINE
        LOADI R1, LINE
        LOADI R2, DIM
        CALL  SAY
        JMP   NEWLINE
EXP2:   LOADI R1, 0
        STORE R1, [LINE]
        LOADI R1, T_NOEVENT
        JMP   WRONG

; ============================================================ completion

K_TAB:  LOAD  R1, [CUR]                 ; the word before the cursor
        SHL   R1, 1
        ADD   R1, R1, LINE
        LOADI R6, 0                     ; R6: letters of the name
        LOADI R4, 0xFFFF                ; R4: folder, from a path before the name
TAB1:   CMP   R1, LINE
        JZ    TAB2
        LOAD  R0, [R1-2]
        CMP   R0, ' '
        JZ    TAB2
        CMP   R0, '/'
        JZ    TAB3
        SUB   R1, R1, 2
        INC   R6
        JMP   TAB1
TAB3:   MOV   R2, R1                    ; a path: go on to its start and ask the kernel
TAB4:   CMP   R2, LINE
        JZ    TAB5
        LOAD  R0, [R2-2]
        CMP   R0, ' '
        JZ    TAB5
        SUB   R2, R2, 2
        JMP   TAB4
TAB5:   PUSH  R1
        LOAD  R3, [R1]
        PUSH  R3
        LOADI R3, 0
        STORE R3, [R1]
        MOV   R3, R1
        MOV   R1, R2
        LOADI R2, 0
        LOADI R0, STAT
        INT   15
        MOV   R4, R0
        POP   R0
        STORE R0, [R3]
        POP   R1
        CMP   R4, 0xFFFF
        JZ    INS3                      ; no such folder
TAB2:   STORE R1, [NAMEAT]
        STORE R6, [NAMELEN]
        LOADI R2, 0
        STORE R2, [MATCHES]
        STORE R2, [LISTING]
        CALL  COMMANDQ                  ; R5 = 1 if this is the first word
        CMP   R4, 0xFFFF
        JZ    TAB6
        LOADI R5, 0
        JMP   TAB7
TAB6:   LOADI R0, FOLDER
        INT   15
        MOV   R4, R0
TAB7:   PUSH  R4
        PUSH  R5
        CALL  CANDIDATES
        POP   R5
        POP   R4
        LOAD  R1, [MATCHES]
        CMP   R1, 0
        JZ    TABE
        LOADI R1, COMMON
        CALL  LENGTHOF
        LOAD  R2, [NAMELEN]
        CMP   R0, R2
        JNZ   TAB8
        LOAD  R1, [MATCHES]
        CMP   R1, 1
        JZ    TAB8
        LOADI R1, 1                     ; nothing more in common: show them all
        STORE R1, [LISTING]
        LOAD  R1, [CUR]
        PUSH  R1
        PUSH  R4
        PUSH  R5
        CALL  LEAVELINE
        POP   R5
        POP   R4
        CALL  CANDIDATES
        CALL  NEWLINE
        CALL  SAYPROMPT
        POP   R1
        STORE R1, [CUR]
        LOADI R1, 0
        STORE R1, [OLDLEN]
        JMP   HERE
TAB8:   LOAD  R6, [NAMELEN]             ; put the common part in place of what was typed
TAB9:   CMP   R6, 0
        JZ    TABA
        CALL  K_BACK
        DEC   R6
        JMP   TAB9
TABA:   LOADI R6, COMMON
TABB:   LOAD  R0, [R6]
        CMP   R0, 0
        JZ    TABC
        CALL  INSERT
        ADD   R6, R6, 2
        JMP   TABB
TABC:   LOAD  R1, [MATCHES]
        CMP   R1, 1
        JNZ   INS3
        LOADI R0, ' '
        LOAD  R1, [KIND]
        CMP   R1, 1
        JNZ   TABD
        LOADI R0, '/'
TABD:   JMP   INSERT
TABE:   LOADI R1, 220                   ; nothing fits
        STORE R1, [0xF830]
        LOADI R1, 60
        STORE R1, [0xF832]
        RET

; COMMANDQ: R5 = 1 if only spaces come before the word at R1.
COMMANDQ: LOADI R5, 1
        LOADI R2, LINE
CQ1:    CMP   R2, R1
        JZ    CQ2
        LOAD  R0, [R2]
        ADD   R2, R2, 2
        CMP   R0, ' '
        JZ    CQ1
        LOADI R5, 0
CQ2:    RET

; CANDIDATES: call MAYBE for every name that can stand here. R4 = folder, R5 = 1 for a command.
CANDIDATES: CMP R5, 0
        JZ    CAN3
        LOADI R6, COMMANDS
CAN1:   LOAD  R1, [R6]
        CMP   R1, 0
        JZ    CAN2
        LOADI R3, 2
        CALL  MAYBE
        ADD   R6, R6, 6
        JMP   CAN1
CAN2:   CALL  SEARCHSET                 ; numbers of the folders with programs
CAN3:   LOADI R6, 1
CAN4:   MOV   R1, R6
        LOADI R2, EBUF
        LOADI R0, ENTRY
        INT   15
        CMP   R0, 0
        JZ    CAN8
        MOV   R3, R0
        LOAD  R0, [EBUF+2]
        CMP   R5, 0
        JNZ   CAN5
        CMP   R0, R4
        JNZ   CAN8
        JMP   CAN7
CAN5:   CMP   R3, 2                     ; programs, without .APP
        JNZ   CAN8
        CMP   R0, R4
        JZ    CAN6A
        LOADI R2, SEARCH
CAN6:   LOAD  R1, [R2]
        CMP   R1, 0xFFFF
        JZ    CAN8
        ADD   R2, R2, 2
        CMP   R1, R0
        JNZ   CAN6
CAN6A:  LOADI R1, EBUF+4
CAN6B:  LOAD  R0, [R1]
        CMP   R0, 0
        JZ    CAN7
        ADD   R1, R1, 2
        CMP   R0, '.'
        JNZ   CAN6B
        LOADI R0, 0
        STORE R0, [R1-2]
CAN7:   LOADI R0, 0                     ; the name ends after 12 letters
        STORE R0, [EBUF+28]
        LOADI R1, EBUF+4
        CALL  MAYBE
CAN8:   INC   R6
        CMP   R6, 192
        JNZ   CAN4
        RET

; MAYBE: name R1 of type R3. Does it begin with what was typed?
MAYBE:  PUSH  R1
        PUSH  R2
        PUSH  R4
        PUSH  R5
        PUSH  R6
        LOAD  R2, [NAMEAT]
        LOAD  R4, [NAMELEN]
        MOV   R5, R1
MAY1:   CMP   R4, 0
        JZ    MAY2
        LOAD  R0, [R2]
        CALL  UPPER
        LOAD  R6, [R5]
        CMP   R0, R6
        JNZ   MAY9
        ADD   R2, R2, 2
        ADD   R5, R5, 2
        DEC   R4
        JMP   MAY1
MAY2:   LOAD  R0, [LISTING]
        CMP   R0, 0
        JZ    MAY4
        CALL  LENGTHOF                  ; three columns of 14
        MOV   R5, R0
        LOADI R0, WHERE
        INT   15
        AND   R0, R0, 255
        CMP   R0, 29
        JC    MAY2A
        CALL  NEWLINE
MAY2A:  PUSH  R1
        LOADI R0, WHERE
        INT   15
        AND   R0, R0, 255
        ADD   R1, R0, 13
        DIV   R1, R1, 14
        MUL   R1, R1, 14
        CALL  COLUMN
        POP   R1
        CALL  PRINT
        JMP   MAY9
MAY4:   LOAD  R0, [MATCHES]
        INC   R0
        STORE R0, [MATCHES]
        CMP   R0, 1
        JNZ   MAY5
        STORE R3, [KIND]
        LOADI R2, COMMON
        CALL  COPYTO
        JMP   MAY9
MAY5:   LOADI R2, COMMON                ; keep what all have in common
MAY6:   LOAD  R0, [R2]
        CMP   R0, 0
        JZ    MAY8
        LOAD  R4, [R1]
        CMP   R0, R4
        JNZ   MAY7
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   MAY6
MAY7:   LOADI R0, 0
        STORE R0, [R2]
        JMP   MAY9
MAY8:   LOAD  R0, [R1]                  ; the same name twice counts once
        CMP   R0, 0
        JNZ   MAY9
        LOAD  R0, [MATCHES]
        CMP   R0, 2
        JNZ   MAY9
        LOADI R0, 1
        STORE R0, [MATCHES]
MAY9:   POP   R6
        POP   R5
        POP   R4
        POP   R2
        POP   R1
        RET

; SEARCHSET: SEARCH = numbers of the folders where programs are looked for.
SEARCHSET: PUSH R6
        LOADI R6, PLACES
        LOADI R3, SEARCH
SST1:   LOAD  R1, [R6]
        CMP   R1, 0
        JZ    SST3
        LOADI R2, 0
        LOADI R0, STAT
        INT   15
        ADD   R6, R6, 2
        CMP   R0, 0xFFFF
        JZ    SST1
        STORE R0, [R3]
        ADD   R3, R3, 2
        JMP   SST1
SST3:   LOADI R0, 0xFFFF
        STORE R0, [R3]
        POP   R6
        RET

; ============================================================ carrying out a command

; EXECUTE: the command in LINE.
EXECUTE: LOADI R4, 1                    ; R4: an alias may still be replaced, once
EXEA:   CALL  FIRSTWORD
        JZ    INS3
        CMP   R4, 0
        JZ    EXEB
        LOADI R4, 0
        LOADI R1, WORD
        LOADI R3, 'A'
        CALL  FINDDEF
        CMP   R0, 0
        JZ    EXEB
        MOV   R1, R0                    ; its text, then what followed the name
        LOADI R2, WORK
        CALL  COPYDEF
        LOADI R0, ' '
        STORE R0, [R2]
        ADD   R2, R2, 2
        MOV   R1, R5
        CALL  COPYTO
        CALL  TOLINE
        JMP   EXEA
EXEB:   LOADI R1, WORD                  ; variables, but ALIAS keeps them for later
        LOADI R2, N_ALIAS
        CALL  SAME
        JZ    EXEC
        CALL  VARIABLES
        CALL  FIRSTWORD
        JZ    INS3
EXEC:   LOADI R6, COMMANDS
EXE3:   LOAD  R2, [R6]
        CMP   R2, 0
        JZ    PROGRAM
        LOADI R1, WORD
        CALL  SAME
        JZ    EXE4
        ADD   R6, R6, 6
        JMP   EXE3
EXE4:   MOV   R1, R5
        LOAD  R0, [R6+2]
        PUSH  R0                        ; the command gets R1 = its arguments
        LOAD  R0, [R1]
        CMP   R0, 0                     ; and Z if there are none
        RET

; FIRSTWORD: WORD = first word of LINE in capitals, R5 = what follows it. Z if the line is empty.
FIRSTWORD: LOADI R1, LINE
        CALL  SKIP
        LOAD  R0, [R1]
        CMP   R0, 0
        JZ    INS3
        STORE R1, [FIRSTAT]
        LOADI R2, WORD                  ; the first word, in capitals
EXE1:   LOAD  R0, [R1]
        CMP   R0, ' '+1
        JC    EXE2
        CALL  UPPER
        STORE R0, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   EXE1
EXE2:   LOADI R0, 0
        STORE R0, [R2]
        CALL  SKIP
        MOV   R5, R1                    ; R5: what follows it
        CMP   R5, 0                     ; not Z
        RET

; ------------------------------------------------------------ aliases and variables
;
; DEFS holds lines like "A NAME=text" for an alias and "S NAME=text" for a variable, each with 10 at its
; end. The file has the same words, so it can be read and changed with Notes.

; FINDDEF: name R1, kind R3. R0 = address of its text, or 0. DEFAT = its line.
FINDDEF: PUSH R2
        PUSH  R4
        PUSH  R5
        LOADI R2, DEFS
FND1:   LOAD  R4, [DEFEND]
        CMP   R2, R4
        JNC   FND8
        STORE R2, [DEFAT]
        LOAD  R0, [R2]
        CMP   R0, R3
        JNZ   FND4
        ADD   R2, R2, 4
        MOV   R5, R1
FND2:   LOAD  R0, [R5]
        LOAD  R4, [R2]
        ADD   R2, R2, 2
        CMP   R0, 0
        JZ    FND3
        ADD   R5, R5, 2
        CMP   R0, R4
        JZ    FND2
        JMP   FND4
FND3:   CMP   R4, '='
        JNZ   FND4
        MOV   R0, R2
        JMP   FND9
FND4:   LOAD  R2, [DEFAT]               ; the next line
FND5:   LOAD  R0, [R2]
        ADD   R2, R2, 2
        CMP   R0, 10
        JNZ   FND5
        JMP   FND1
FND8:   LOADI R0, 0
FND9:   POP   R5
        POP   R4
        POP   R2
        RET
; COPYDEF: the text at R1 goes to R2, which ends at its final 0.
COPYDEF: LOAD R0, [R1]
        CMP   R0, 10
        JZ    CDF1
        STORE R0, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   COPYDEF
CDF1:   LOADI R0, 0
        STORE R0, [R2]
        RET
; TOLINE: WORK becomes the line, or nothing if it is too long.
TOLINE: LOADI R1, WORK
        CALL  LENGTHOF
        LOADI R2, LINE
        CMP   R0, MOST+1
        JC    COPYTO
        LOADI R0, 0
        STORE R0, [LINE]
        LOADI R1, T_TOOLONG
        JMP   WRONG
; NAMED: Z if R0 is a letter, a digit or _, for names. R0 becomes a capital.
NAMED:  CALL  UPPER
        CMP   R0, '_'
        JZ    NMD9
        CMP   R0, '0'
        JC    NMD8
        CMP   R0, '9'+1
        JC    NMD7
        CMP   R0, 'A'
        JC    NMD8
        CMP   R0, 'Z'+1
        JNC   NMD8
NMD7:   CMP   R0, R0
        RET
NMD8:   PUSH  R0
        LOADI R0, 1
        CMP   R0, 0
        POP   R0
NMD9:   RET
; VARIABLES: $NAME in LINE becomes its text, or nothing if there is none. $$ is one $.
VARIABLES: LOADI R1, LINE
        LOADI R2, WORK
VAR1:   CMP   R2, WORK+250              ; so that a text of 120 still fits behind it
        JNC   VAR9
        LOAD  R0, [R1]
        STORE R0, [R2]
        CMP   R0, 0
        JZ    VAR9
        ADD   R1, R1, 2
        CMP   R0, '$'
        JZ    VAR3
VAR2:   ADD   R2, R2, 2
        JMP   VAR1
VAR3:   LOAD  R0, [R1]
        CMP   R0, '$'
        JNZ   VAR4
        ADD   R1, R1, 2
        JMP   VAR2
VAR4:   CALL  NAMED
        JNZ   VAR2                      ; a $ alone
        LOADI R3, DNAME
        LOADI R4, 12
VAR5:   LOAD  R0, [R1]
        CALL  NAMED
        JNZ   VAR6
        ADD   R1, R1, 2
        CMP   R4, 0
        JZ    VAR5
        DEC   R4
        STORE R0, [R3]
        ADD   R3, R3, 2
        JMP   VAR5
VAR6:   LOADI R0, 0
        STORE R0, [R3]
        PUSH  R1
        LOADI R1, DNAME
        LOADI R3, 'S'
        CALL  FINDDEF
        CMP   R0, 0
        JZ    VAR7
        MOV   R1, R0
        CALL  COPYDEF
VAR7:   POP   R1
        JMP   VAR1
VAR9:   LOADI R0, 0
        STORE R0, [R2]
        JMP   TOLINE

C_ALIAS: LOADI R3, 'A'
        JMP   DEFINE
C_SET:  LOADI R3, 'S'
; DEFINE: kind R3, R1 = NAME=text, NAME, or nothing.
DEFINE: LOAD  R0, [R1]
        CMP   R0, 0
        JZ    DLIST
        LOADI R2, DNAME
        LOADI R4, 12
DEF1:   LOAD  R0, [R1]
        ADD   R1, R1, 2
        CMP   R0, '='
        JZ    DEF2
        CMP   R0, 0
        JZ    DEF2
        CALL  NAMED
        JNZ   DEF8
        CMP   R4, 0
        JZ    DEF8
        DEC   R4
        STORE R0, [R2]
        ADD   R2, R2, 2
        JMP   DEF1
DEF2:   PUSH  R0
        LOADI R0, 0
        STORE R0, [R2]
        POP   R0
        CMP   R4, 12
        JZ    DEF8                      ; no name
        CMP   R0, 0
        JZ    DSHOW
        MOV   R5, R1                    ; R5: the text
        CALL  DLOAD                     ; another terminal may have changed the file
        LOADI R1, DNAME
        CALL  FINDDEF
        CMP   R0, 0
        JZ    DEF4
        LOAD  R1, [DEFAT]               ; take the old line out
        MOV   R2, R0
        LOAD  R4, [DEFEND]
DEF3:   LOAD  R0, [R2]
        ADD   R2, R2, 2
        CMP   R0, 10
        JNZ   DEF3
DEF3A:  CMP   R2, R4
        JZ    DEF3B
        LOAD  R0, [R2]
        STORE R0, [R1]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   DEF3A
DEF3B:  STORE R1, [DEFEND]
DEF4:   LOAD  R0, [R5]
        CMP   R0, 0
        JZ    DSAVE                     ; NAME= only takes it away
        MOV   R1, R5
        CALL  LENGTHOF
        SHL   R0, 1
        LOAD  R2, [DEFEND]
        ADD   R0, R0, R2
        CMP   R0, DEFS+1968
        JNC   DEF9
        STORE R3, [R2]                  ; the new line goes to the end
        LOADI R0, ' '
        STORE R0, [R2+2]
        ADD   R2, R2, 4
        LOADI R1, DNAME
        CALL  COPYTO
        LOADI R0, '='
        STORE R0, [R2]
        ADD   R2, R2, 2
        MOV   R1, R5
        CALL  COPYTO
        LOADI R0, 10
        STORE R0, [R2]
        ADD   R2, R2, 2
        STORE R2, [DEFEND]
        JMP   DSAVE
DEF8:   LOADI R1, T_DEFINE
        JMP   WRONG
DEF9:   LOADI R1, T_DEFFULL
        JMP   WRONG

DSHOW:  LOADI R1, DNAME
        CALL  FINDDEF
        CMP   R0, 0
        JNZ   DSH1
        LOADI R1, T_NODEF
        JMP   WRONG
DSH1:   MOV   R4, R0
DSH2:   LOAD  R1, [R4]
        CALL  CHAR
        ADD   R4, R4, 2
        CMP   R1, 10
        JNZ   DSH2
        RET
DLIST:  LOADI R4, DEFS                  ; all of kind R3
DLI1:   LOAD  R0, [DEFEND]
        CMP   R4, R0
        JNC   NMD9
        LOAD  R5, [R4]                  ; R5: kind of this line
        CMP   R5, 10
        JZ    DLI3
        ADD   R4, R4, 4
DLI2:   LOAD  R1, [R4]
        CMP   R5, R3
        JNZ   DLI4
        CALL  CHAR
DLI4:   CMP   R1, 10
        JZ    DLI3
        ADD   R4, R4, 2
        JMP   DLI2
DLI3:   ADD   R4, R4, 2
        JMP   DLI1

DSAVE:  LOADI R1, T_DEFS
        LOADI R2, 1
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    DSV9
        MOV   R1, R0
        LOADI R2, DEFS
        LOAD  R3, [DEFEND]
        SUB   R3, R3, R2
        SHR   R3, 1
        LOADI R0, WRITE
        INT   15
DSV8:   LOADI R0, CLOSE
        INT   15
DSV9:   RET
DLOAD:  PUSH  R3
        LOADI R2, DEFS
        STORE R2, [DEFEND]
        LOADI R1, T_DEFS
        LOADI R2, 0
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    DLD9
        MOV   R1, R0
        LOADI R2, DEFS
        LOADI R3, DMOST
        LOADI R0, READ
        INT   15
        SHL   R0, 1
        ADD   R2, R2, R0
        CALL  DSV8
DLD1:   CMP   R2, DEFS                  ; it ends with the last whole line
        JZ    DLD2
        LOAD  R0, [R2-2]
        CMP   R0, 10
        JZ    DLD2
        SUB   R2, R2, 2
        JMP   DLD1
DLD2:   STORE R2, [DEFEND]
DLD9:   POP   R3
        RET

SKIP:   LOAD  R0, [R1]                  ; R1 goes to the next word
        CMP   R0, ' '
        JNZ   INS3
        ADD   R1, R1, 2
        JMP   SKIP
; SAME: Z if the texts at R1 and R2 are the same.
SAME:   PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
SAM1:   LOAD  R3, [R1]
        LOAD  R4, [R2]
        CMP   R3, R4
        JNZ   SAM2
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        CMP   R3, 0
        JNZ   SAM1
SAM2:   POP   R4
        POP   R3
        POP   R2
        POP   R1
        RET
; SPLIT: end the word at R1, R2 = the word after it.
SPLIT:  MOV   R2, R1
SPL1:   LOAD  R0, [R2]
        CMP   R0, 0
        JZ    SPL3
        CMP   R0, ' '
        JZ    SPL2
        ADD   R2, R2, 2
        JMP   SPL1
SPL2:   LOADI R0, 0
        STORE R0, [R2]
        ADD   R2, R2, 2
        LOAD  R0, [R2]
        CMP   R0, ' '
        JZ    SPL2
SPL3:   RET

; PROGRAM: WORD is no command, so look for a program, R5 = its argument.
PROGRAM: LOADI R1, WORD
        LOADI R2, EBUF
        LOADI R0, STAT
        INT   15
        CMP   R0, 0xFFFF
        JZ    PRG1
        LOAD  R0, [EBUF]
        CMP   R0, 1
        JNZ   START
        LOADI R0, CHDIR                 ; the name of a folder: go there
        INT   15
        RET
PRG1:   LOADI R6, PLACES-2              ; first here, then in the folders for programs
        LOADI R2, WORK
        JMP   PRG3
PRG2:   LOAD  R1, [R6]
        CMP   R1, 0
        JZ    PRG5
        LOADI R2, WORK
        CALL  COPYTO
        LOADI R0, '/'
        STORE R0, [R2]
        ADD   R2, R2, 2
PRG3:   LOADI R1, WORD
        CALL  COPYTO
        LOADI R1, T_APP
        CALL  COPYTO
        LOADI R1, WORK
        LOADI R2, 0
        LOADI R0, STAT
        INT   15
        ADD   R6, R6, 2
        CMP   R0, 0xFFFF
        JZ    PRG2
        JMP   START
PRG5:   LOADI R1, WORD
        LOADI R2, ERROR
        CALL  SAY
        LOADI R1, T_UNKNOWN
        JMP   WRONG

; START: run the program at path R1 with the argument at R5, and report how it went.
START:  MOV   R2, R5                    ; the kernel keeps 39 characters. The rest would be lost without a word
        CMP   R2, 0
        JZ    STR0
        ADD   R4, R5, 80
STR7:   LOAD  R0, [R2]
        CMP   R0, 0
        JZ    STR0
        ADD   R2, R2, 2
        CMP   R2, R4
        JNZ   STR7
        LOADI R1, T_LONGARG
        JMP   WRONG
STR0:   LOADI R0, NOTES
        INT   15
        MOV   R4, R0
        LOAD  R6, [R4]                  ; crashes so far
        MOV   R2, R5
        LOADI R0, RUN
        INT   15
        CMP   R0, 0xFFFE
        JZ    STR8
        LOAD  R1, [R4]
        CMP   R1, R6
        JZ    STR9
        LOADI R0, WHERE                 ; start on a new line
        INT   15
        AND   R0, R0, 255
        JZ    STR1
        CALL  NEWLINE
STR1:   LOADI R1, ERROR
        CALL  COLOUR
        LOADI R1, T_CRASH
        CALL  PRINT
        LOAD  R1, [R4+2]
        SUB   R1, R1, 8
        SHL   R1, 1
        CMP   R1, 18
        JNC   STR2
        LOAD  R1, [R1+CRASHES]
        CALL  PRINT
STR2:   LOADI R1, T_AT
        CALL  PRINT
        LOAD  R1, [R4+4]
        CALL  HEX4
        LOADI R1, PLAIN
        CALL  COLOUR
        JMP   NEWLINE
STR8:   LOADI R1, T_CANNOT
        JMP   WRONG
STR9:   RET

; ============================================================ the commands: R1 = arguments, Z if there are none

C_HELP: JNZ   HLP3
        LOADI R6, COMMANDS
HLP1:   LOAD  R1, [R6]
        CMP   R1, 0
        JZ    HLP2
        LOAD  R0, [R6+4]
        LOAD  R0, [R0]
        CMP   R0, '-'                   ; another name for a command
        JZ    HLP1B
        LOADI R2, BRIGHT
        CALL  SAY
        LOADI R1, 9
        CALL  COLUMN
        LOAD  R1, [R6+4]
        CALL  HLPFIRST
HLP1B:  ADD   R6, R6, 6
        JMP   HLP1
HLP2:   LOADI R1, T_HELP2
        JMP   PRINT
HLP3:   CALL  SPLIT                     ; HELP command
        MOV   R3, R1
HLP4:   LOAD  R0, [R3]
        CMP   R0, 0
        JZ    HLP5
        CALL  UPPER
        STORE R0, [R3]
        ADD   R3, R3, 2
        JMP   HLP4
HLP5:   LOADI R6, COMMANDS
HLP6:   LOAD  R2, [R6]
        CMP   R2, 0
        JZ    HLP7
        CALL  SAME
        JZ    HLP8
        ADD   R6, R6, 6
        JMP   HLP6
HLP7:   LOADI R1, T_NOCOMMAND
        JMP   WRONG
HLP8:   LOAD  R1, [R6+4]
        CALL  PRINT
        JMP   NEWLINE
; HLPFIRST: the help text R1 up to its first new line.
HLPFIRST: MOV R2, R1
HLF1:   LOAD  R1, [R2]
        CMP   R1, 0
        JZ    NEWLINE
        CMP   R1, 10
        JZ    NEWLINE
        CALL  CHAR
        ADD   R2, R2, 2
        JMP   HLF1

C_VER:  LOADI R1, T_VER
        JMP   PRINT

C_SYSINFO: LOADI R1, T_VER
        CALL  PRINT
        LOADI R1, T_SYS1
        CALL  PRINT
        LOAD  R2, [DEVICES]             ; one bit for each device
        LOADI R1, 0
SYI1:   CMP   R2, 0
        JZ    SYI2
        AND   R3, R2, 1
        ADD   R1, R1, R3
        SHR   R2, 1
        JMP   SYI1
SYI2:   CALL  NUMBER
        LOADI R1, T_SYS2
        CALL  PRINT
        JMP   C_FREE

C_FREE: LOADI R0, FREE
        INT   15
        SHR   R1, R0, 1
        CALL  NUMBER
        LOADI R1, T_FREE
        JMP   PRINT

C_CPU:  LOADI R1, T_CPU1
        CALL  PRINT
        LOAD  R2, [CYCLES_LOW]          ; reading the low half holds the high one
        LOAD  R1, [CYCLES_HIGH]
        CALL  HEX4
        MOV   R1, R2
        CALL  HEX4
        LOADI R1, T_CPU2
        JMP   PRINT

C_MEM:  LOADI R1, T_MEM1
        CALL  PRINT
        LOADI R0, PROCS
        INT   15
        MOV   R6, R0
        LOADI R5, 8
        LOADI R1, 0
MEM1:   LOAD  R2, [R6]
        CMP   R2, 0
        JZ    MEM2
        INC   R1
MEM2:   ADD   R6, R6, 32
        DEC   R5
        JNZ   MEM1
        CALL  NUMBER
        LOADI R1, T_MEM2
        JMP   PRINT

; DIR folder
C_DIR:  LOADI R0, FOLDER
        INT   15
        MOV   R5, R0
        LOAD  R0, [R1]
        CMP   R0, 0
        JZ    DIR1
        LOADI R2, EBUF
        LOADI R0, STAT
        INT   15
        CMP   R0, 0xFFFF
        JZ    NOFILE
        MOV   R5, R0
        LOAD  R0, [EBUF]
        CMP   R0, 1
        JZ    DIR1
        JMP   DIRLINE
DIR1:   LOADI R6, 1
        LOADI R4, 0                     ; how many
        LOADI R7, 0                     ; blocks
DIR2:   MOV   R1, R6
        LOADI R2, EBUF
        LOADI R0, ENTRY
        INT   15
        CMP   R0, 0
        JZ    DIR3
        LOAD  R0, [EBUF+2]
        CMP   R0, R5
        JNZ   DIR3
        CALL  DIRLINE
        INC   R4
        LOAD  R0, [EBUF+30]
        ADD   R0, R0, 255
        SHR   R0, 8
        ADD   R7, R7, R0
DIR3:   INC   R6
        CMP   R6, 192
        JNZ   DIR2
        MOV   R1, R4
        CALL  NUMBER
        LOADI R1, T_DIR1
        CALL  PRINT
        INC   R7
        SHR   R1, R7, 1
        CALL  NUMBER
        LOADI R1, T_DIR2
        JMP   PRINT

; DIRLINE: name, kind, size and age of the entry in EBUF.
DIRLINE: PUSH R4
        PUSH  R5
        PUSH  R6
        LOAD  R5, [EBUF]
        LOADI R0, 0
        STORE R0, [EBUF+28]
        LOADI R2, PLAIN
        CMP   R5, 1
        JNZ   DLN1
        LOADI R2, ACCENT
DLN1:   CMP   R5, 2
        JNZ   DLN2
        LOADI R2, BRIGHT
DLN2:   LOADI R1, EBUF+4
        CALL  SAY
        LOADI R1, 13
        CALL  COLUMN
        SHL   R1, R5, 1
        LOAD  R1, [R1+KINDS-2]
        LOADI R2, DIM
        CALL  SAY
        LOADI R1, 21
        CALL  COLUMN
        CMP   R5, 1
        JZ    DLN5
        LOAD  R1, [EBUF+30]             ; its length in words
        CMP   R1, 32768
        JNC   DLN3
        SHL   R1, 1
        LOADI R2, 6
        CALL  RIGHT
        JMP   DLN4
DLN3:   SHR   R1, 9
        LOADI R2, 5
        CALL  RIGHT
        LOADI R1, 'K'
        CALL  CHAR
DLN4:   CALL  SPACE
        LOAD  R1, [EBUF+34]
        LOAD  R2, [DAY]
        SUB   R1, R2, R1
        JNZ   DLN6
        CALL  SPACE
        LOAD  R2, [EBUF+36]
        DIV   R1, R2, 60
        CALL  TWO
        LOADI R1, ':'
        CALL  CHAR
        MOD   R1, R2, 60
        CALL  TWO
        JMP   DLN5
DLN6:   CMP   R1, 1000
        JNC   DLN5
        LOADI R2, 3
        CALL  RIGHT
        LOADI R1, T_DAYS
        CALL  PRINT
DLN5:   CALL  NEWLINE
        POP   R6
        POP   R5
        POP   R4
        RET

C_CD:   JZ    CD1
        LOADI R0, CHDIR
        INT   15
        CMP   R0, 0
        JNZ   NOFOLDER
        RET
CD1:    LOADI R0, FOLDER
        INT   15
        MOV   R1, R0
        LOADI R2, WORK
        LOADI R0, PATH
        INT   15
        LOADI R1, WORK
        CALL  PRINT
        JMP   NEWLINE

NOFILE: LOADI R1, T_NOFILE
        JMP   WRONG
NOFOLDER: LOADI R1, T_NOFOLDER
        JMP   WRONG
NONAME: LOADI R1, T_NONAME
        JMP   WRONG

; LIST file: its text. Ctrl+C stops it.
C_LIST: JZ    NONAME
        LOADI R2, EBUF
        LOADI R0, STAT
        INT   15
        CMP   R0, 0xFFFF
        JZ    NOFILE
        LOAD  R0, [EBUF]
        CMP   R0, 2
        JZ    LIS8
        CMP   R0, 4
        JZ    LIS8
        LOADI R2, 0
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    NOFILE
        MOV   R4, R0
LIS1:   MOV   R1, R4
        LOADI R2, BLOCK
        LOADI R3, 256
        LOADI R0, READ
        INT   15
        CMP   R0, 0
        JZ    LIS4
        MOV   R3, R0
        LOADI R2, BLOCK
LIS2:   LOAD  R1, [R2]
        CALL  CHAR
        ADD   R2, R2, 2
        LOADI R0, KEY
        INT   15
        CMP   R0, 131
        JZ    LIS4
        DEC   R3
        JNZ   LIS2
        JMP   LIS1
LIS4:   MOV   R1, R4
        LOADI R0, CLOSE
        INT   15
        JMP   NEWLINE
LIS8:   LOADI R1, T_NOTEXT
        JMP   WRONG

; LOAD program: check it and say what it is. RUN without a name starts it.
C_LOAD: JZ    NONAME
        LOADI R2, 0
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    NOFILE
        PUSH  R1
        MOV   R1, R0
        LOADI R2, BLOCK
        LOADI R3, 16
        LOADI R0, READ
        INT   15
        LOADI R0, CLOSE
        INT   15
        POP   R1
        LOAD  R0, [BLOCK]
        CMP   R0, 0x5631
        JNZ   LOA9
        LOADI R2, LOADED
        CALL  COPYTO
        LOADI R6, BLOCK+16              ; its title, two letters in a word
LOA1:   LOAD  R5, [R6]
        AND   R1, R5, 255
        JZ    LOA3
        CALL  CHAR
        SHR   R1, R5, 8
        JZ    LOA3
        CALL  CHAR
        ADD   R6, R6, 2
        CMP   R6, BLOCK+32
        JNZ   LOA1
LOA3:   LOADI R1, T_LOAD1
        CALL  PRINT
        LOAD  R1, [BLOCK+6]
        CALL  NUMBER
        LOADI R1, T_LOAD2
        CALL  PRINT
        LOAD  R1, [BLOCK+8]
        CALL  NUMBER
        LOADI R1, T_LOAD3
        JMP   PRINT
LOA9:   LOADI R1, T_CANNOT
        JMP   WRONG

C_RUN:  JNZ   RUN1
        LOADI R1, LOADED
        LOAD  R0, [R1]
        CMP   R0, 0
        JZ    NONAME
        LOADI R5, T_EMPTY
        JMP   START
RUN1:   LOADI R2, LINE                  ; the same as the name without RUN
RUN2:   LOAD  R0, [R1]
        STORE R0, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        CMP   R0, 0
        JNZ   RUN2
        LOADI R1, LINE
        LOADI R2, WORD
RUN3:   LOAD  R0, [R1]
        CMP   R0, ' '+1
        JC    RUN4
        CALL  UPPER
        STORE R0, [R2]
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        JMP   RUN3
RUN4:   LOADI R0, 0
        STORE R0, [R2]
        CALL  SKIP
        MOV   R5, R1
        JMP   PROGRAM

C_EDIT: MOV   R5, R1
        LOADI R1, T_NOTES
        JMP   START

; SAVE file: type a text, line by line.
C_SAVE: JZ    NONAME
        LOADI R2, 1
        LOADI R0, OPEN
        INT   15
        CMP   R0, 0xFFFF
        JZ    CANNOTW
        STORE R0, [SAVING]
        LOADI R1, T_SAVE
        LOADI R2, DIM
        CALL  SAY
SAV1:   LOADI R6, BLOCK
SAV2:   LOADI R0, WAITKEY
        INT   15
        CMP   R0, 131
        JZ    SAV5
        CMP   R0, 10
        JZ    SAV4
        CMP   R0, 8
        JZ    SAV3
        CMP   R0, ' '
        JC    SAV2
        CMP   R0, 127
        JNC   SAV2
        CMP   R6, BLOCK+500
        JZ    SAV2
        STORE R0, [R6]
        ADD   R6, R6, 2
        MOV   R1, R0
        CALL  CHAR
        JMP   SAV2
SAV3:   CMP   R6, BLOCK
        JZ    SAV2
        SUB   R6, R6, 2
        MOV   R1, R0
        CALL  CHAR
        JMP   SAV2
SAV4:   CALL  NEWLINE
        CMP   R6, BLOCK                 ; an empty line ends the text
        JZ    SAV5
        LOADI R0, 10
        STORE R0, [R6]
        SUB   R3, R6, BLOCK
        SHR   R3, 1
        INC   R3
        LOADI R2, BLOCK
        LOAD  R1, [SAVING]
        LOADI R0, WRITE
        INT   15
        JMP   SAV1
SAV5:   LOAD  R1, [SAVING]
        LOADI R0, CLOSE
        INT   15
        LOADI R1, T_SAVED
        JMP   PRINT
CANNOTW: LOADI R1, T_CANNOTW
        JMP   WRONG

C_DEL:  JZ    NONAME
        LOADI R2, 0
        LOADI R0, STAT
        INT   15
        CMP   R0, 0xFFFF
        JZ    NOFILE
        LOADI R0, DELETE
        INT   15
        CMP   R0, 0
        JNZ   DEL1
        RET
DEL1:   LOADI R1, T_CANNOTD
        JMP   WRONG

C_MKDIR: JZ   NONAME
        LOADI R0, MKDIR
        INT   15
        CMP   R0, 0xFFFF
        JZ    CANNOTW
        RET

; INTO: the arguments are a file and where it goes. R1 = file, R2 = new path; a folder means the same name in it.
INTO:   CALL  SPLIT
        LOAD  R0, [R2]
        CMP   R0, 0
        JZ    INT9
        PUSH  R1
        MOV   R1, R2
        PUSH  R2
        LOADI R2, EBUF
        LOADI R0, STAT
        INT   15
        POP   R2
        POP   R1
        CMP   R0, 0xFFFF
        JZ    INT8
        LOAD  R0, [EBUF]
        CMP   R0, 1
        JNZ   INT8
        PUSH  R1
        MOV   R1, R2
        LOADI R2, WORK
        CALL  COPYTO
        LOADI R0, '/'
        STORE R0, [R2]
        ADD   R2, R2, 2
        POP   R1
        PUSH  R1
        MOV   R3, R1                    ; the last part of the old path
INT1:   LOAD  R0, [R3]
        ADD   R3, R3, 2
        CMP   R0, '/'
        JNZ   INT2
        MOV   R1, R3
INT2:   CMP   R0, 0
        JNZ   INT1
        CALL  COPYTO
        POP   R1
        LOADI R2, WORK
INT8:   LOAD  R0, [R1]
        CMP   R0, 0
        RET
INT9:   POP   R0                        ; skip the caller
        JMP   NONAME

C_MOVE: JZ    NONAME
        CALL  INTO
        LOADI R0, RENAME
        INT   15
        CMP   R0, 0
        JNZ   CANNOTW
        RET

C_COPY: JZ    NONAME
        CALL  INTO
        PUSH  R2
        LOADI R2, 0
        LOADI R0, OPEN
        INT   15
        POP   R2
        CMP   R0, 0xFFFF
        JZ    NOFILE
        MOV   R5, R0                    ; R5 from, R6 to
        MOV   R1, R2
        LOADI R2, 1
        LOADI R0, OPEN
        INT   15
        MOV   R6, R0
        CMP   R6, 0xFFFF
        JZ    COP8
COP1:   MOV   R1, R5
        LOADI R2, BLOCK
        LOADI R3, 256
        LOADI R0, READ
        INT   15
        CMP   R0, 0
        JZ    COP2
        MOV   R3, R0
        MOV   R1, R6
        LOADI R0, WRITE
        INT   15
        CMP   R0, R3
        JZ    COP1
        LOADI R1, T_FULL
        CALL  WRONG
COP2:   MOV   R1, R6
        LOADI R0, CLOSE
        INT   15
        MOV   R1, R5
        LOADI R0, CLOSE
        INT   15
        RET
COP8:   MOV   R1, R5
        LOADI R0, CLOSE
        INT   15
        JMP   CANNOTW

C_CLS:  LOADI R0, CLS
        INT   15
        RET
C_ECHO: CALL  PRINT
        JMP   NEWLINE

; HISTORY, HISTORY CLEAR, HISTORY n
C_HISTORY: JZ HIS1
        LOADI R2, LINE                  ; R1 stays in LINE: compare with the number first
        CALL  DECIMAL
        JC    HIS5
        CMP   R0, 101
        JC    HIS3
        LOADI R0, 100
HIS3:   STORE R0, [HMAX]
HIS4:   LOAD  R0, [HMAX]
        LOAD  R1, [HCOUNT]
        CMP   R0, R1
        JNC   HIS6
        CALL  HDROP
        JMP   HIS4
HIS6:   CALL  HSAVE
        LOADI R1, T_HIS1
        CALL  PRINT
        LOAD  R1, [HMAX]
        CALL  NUMBER
        LOADI R1, T_HIS2
        JMP   PRINT
HIS5:   LOAD  R0, [R1]
        CALL  UPPER
        CMP   R0, 'C'
        JNZ   HIS7
        LOADI R0, 0
        STORE R0, [HCOUNT]
        LOADI R0, HBUF
        STORE R0, [HEND]
        JMP   HSAVE
HIS7:   LOADI R1, T_HIS3
        JMP   WRONG
HIS1:   LOADI R4, 0
HIS2:   LOAD  R0, [HCOUNT]
        CMP   R4, R0
        JZ    INS3
        ADD   R1, R4, 1
        LOADI R2, 3
        CALL  RIGHT
        CALL  SPACE
        CALL  SPACE
        MOV   R1, R4
        CALL  HFIND
        CALL  PRINT
        CALL  NEWLINE
        INC   R4
        JMP   HIS2

C_DATE: LOAD  R1, [HOURS]
        CALL  TWO
        LOADI R1, ':'
        CALL  CHAR
        LOAD  R1, [MINUTES]
        CALL  TWO
        LOADI R1, ':'
        CALL  CHAR
        LOAD  R1, [SECONDS]
        CALL  TWO
        LOADI R1, T_DATE1
        CALL  PRINT
        LOAD  R4, [DAY]                 ; days since 1 January 2000, a leap year
        LOADI R5, 2000
DAT1:   LOADI R6, 366                   ; every fourth year is one, until 2099
        AND   R1, R5, 3
        JZ    DAT2
        LOADI R6, 365
DAT2:   CMP   R4, R6
        JC    DAT3
        SUB   R4, R4, R6
        INC   R5
        JMP   DAT1
DAT3:   LOADI R3, MONTHS
DAT4:   LOAD  R2, [R3]
        CMP   R3, MONTHS+4              ; February
        JNZ   DAT5
        ADD   R2, R2, R6
        SUB   R2, R2, 365
DAT5:   CMP   R4, R2
        JC    DAT6
        SUB   R4, R4, R2
        ADD   R3, R3, 4
        JMP   DAT4
DAT6:   ADD   R1, R4, 1
        CALL  NUMBER
        CALL  SPACE
        LOAD  R1, [R3+2]
        CALL  PRINT
        CALL  SPACE
        MOV   R1, R5
        CALL  NUMBER
        JMP   NEWLINE

C_GAMES: LOADI R1, T_GAMES
        JMP   C_DIR

; PS: the table of processes, as the kernel has it.
C_PS:   LOADI R1, T_PS
        LOADI R2, DIM
        CALL  SAY
        LOADI R0, PROCS
        INT   15
        MOV   R6, R0
        LOADI R5, 0
PS1:    LOAD  R4, [R6]
        CMP   R4, 0
        JZ    PS2
        MOV   R1, R5
        LOADI R2, 2
        CALL  RIGHT
        CALL  SPACE
        CALL  SPACE
        LOAD  R1, [R6+2]
        LOADI R2, EBUF
        LOADI R0, ENTRY
        INT   15
        LOADI R0, 0
        STORE R0, [EBUF+28]
        LOADI R1, EBUF+4
        CALL  PRINT
        LOADI R1, 18
        CALL  COLUMN
        SHL   R1, R4, 1
        LOAD  R1, [R1+STATES-2]
        CALL  PRINT
        LOADI R1, 29
        CALL  COLUMN
        LOAD  R1, [R6+8]
        SHL   R1, 1
        LOADI R2, 5
        CALL  RIGHT
        CALL  NEWLINE
PS2:    ADD   R6, R6, 32
        INC   R5
        CMP   R5, 8
        JNZ   PS1
        RET

C_KILL: JZ    NONAME
        CALL  DECIMAL
        JC    NONAME
        MOV   R1, R0
        LOADI R0, KILL
        INT   15
        CMP   R0, 0
        JZ    INS3
        LOADI R1, T_CANNOTK
        JMP   WRONG

; DUMP address: 128 bytes of memory.
C_DUMP: LOADI R4, 0
DMP1:   LOAD  R0, [R1]
        CMP   R0, '0'
        JC    DMP3
        CALL  UPPER
        CMP   R0, 'F'+1
        JNC   DMP3
        SUB   R0, R0, '0'
        CMP   R0, 10
        JC    DMP2
        SUB   R0, R0, 7
DMP2:   SHL   R4, 4
        ADD   R4, R4, R0
        ADD   R1, R1, 2
        JMP   DMP1
DMP3:   AND   R4, R4, 0xFFFE
        CMP   R4, 0xEF80                ; reading the devices would change them
        JNC   DMP9
        LOADI R6, 16
DMP4:   MOV   R1, R4
        CALL  HEX4
        LOADI R3, 0
DMP5:   CALL  SPACE
        ADD   R1, R4, R3
        LOAD  R1, [R1]
        CALL  HEX4
        ADD   R3, R3, 2
        CMP   R3, 8
        JNZ   DMP5
        CALL  SPACE
        CALL  SPACE
        LOADI R3, 0
DMP6:   ADD   R1, R4, R3
        LOAD  R1, [R1]
        CMP   R1, ' '
        JC    DMP7
        CMP   R1, 127
        JC    DMP8
DMP7:   LOADI R1, '.'
DMP8:   CALL  CHAR
        ADD   R3, R3, 2
        CMP   R3, 8
        JNZ   DMP6
        CALL  NEWLINE
        ADD   R4, R4, 8
        DEC   R6
        JNZ   DMP4
        RET
DMP9:   LOADI R1, T_DUMP
        JMP   WRONG

C_EXIT: LOADI R1, 0
        LOADI R0, EXIT
        INT   15

; ============================================================ data

        .data
KEYS:   .word 1, K_UP, 2, K_DOWN, 3, K_LEFT, 4, K_RIGHT, 6, K_HOME, 7, K_END, 8, K_BACK, 9, K_TAB, 10, K_ENTER, 127, K_DEL
        .word 129, K_HOME, 131, K_CTRLC, 133, K_END, 139, K_KILLR, 140, K_CTRLL, 146, K_SEARCH, 149, K_ERASE, 0

DEFEND: .word DEFS
HMAX:   .word 100                       ; commands to remember
HCOUNT: .word 0
HEND:   .word HBUF
HPOS:   .word 0
HIDDEN: .word 0

; name, routine, help
COMMANDS: .word N_HELP, C_HELP, H_HELP, N_DIR, C_DIR, H_DIR, N_LS, C_DIR, H_LS, N_CD, C_CD, H_CD
        .word N_LIST, C_LIST, H_LIST, N_TYPE, C_LIST, H_TYPE, N_EDIT, C_EDIT, H_EDIT, N_SAVE, C_SAVE, H_SAVE
        .word N_COPY, C_COPY, H_COPY, N_MOVE, C_MOVE, H_MOVE, N_REN, C_MOVE, H_REN, N_DEL, C_DEL, H_DEL
        .word N_MKDIR, C_MKDIR, H_MKDIR, N_LOAD, C_LOAD, H_LOAD, N_RUN, C_RUN, H_RUN, N_GAMES, C_GAMES, H_GAMES
        .word N_PS, C_PS, H_PS, N_KILL, C_KILL, H_KILL, N_HISTORY, C_HISTORY, H_HISTORY, N_MEM, C_MEM, H_MEM
        .word N_CPU, C_CPU, H_CPU, N_FREE, C_FREE, H_FREE, N_SYSINFO, C_SYSINFO, H_SYSINFO, N_DUMP, C_DUMP, H_DUMP
        .word N_DATE, C_DATE, H_DATE, N_ECHO, C_ECHO, H_ECHO, N_CLS, C_CLS, H_CLS, N_VER, C_VER, H_VER
        .word N_ALIAS, C_ALIAS, H_ALIAS, N_SET, C_SET, H_SET, N_EXIT, C_EXIT, H_EXIT, 0
N_HELP: .string "HELP"
N_DIR:  .string "DIR"
N_LS:   .string "LS"
N_CD:   .string "CD"
N_LIST: .string "LIST"
N_TYPE: .string "TYPE"
N_EDIT: .string "EDIT"
N_SAVE: .string "SAVE"
N_COPY: .string "COPY"
N_MOVE: .string "MOVE"
N_REN:  .string "REN"
N_DEL:  .string "DEL"
N_MKDIR: .string "MKDIR"
N_LOAD: .string "LOAD"
N_RUN:  .string "RUN"
N_GAMES: .string "GAMES"
N_PS:   .string "PS"
N_KILL: .string "KILL"
N_HISTORY: .string "HISTORY"
N_MEM:  .string "MEM"
N_CPU:  .string "CPU"
N_FREE: .string "FREE"
N_SYSINFO: .string "SYSINFO"
N_DUMP: .string "DUMP"
N_DATE: .string "DATE"
N_ECHO: .string "ECHO"
N_CLS:  .string "CLS"
N_VER:  .string "VER"
N_ALIAS: .string "ALIAS"
N_SET:  .string "SET"
N_EXIT: .string "EXIT"

H_HELP: .string "these lines\nHELP command says more about it"
H_DIR:  .string "what is in a folder\nDIR, DIR folder or DIR file.\nName, kind, bytes, and when it was\nchanged. LS does the same"
H_LS:   .string "-\nthe same as DIR"
H_CD:   .string "go to another folder\nCD folder. CD .. goes up, CD / to the\ntop, and CD alone says where you are"
H_LIST: .string "show a text\nLIST file. Ctrl+C stops it.\nTYPE does the same"
H_TYPE: .string "-\nthe same as LIST"
H_EDIT: .string "write in Notes\nEDIT file opens or creates it"
H_SAVE: .string "type a text into a file\nSAVE file, then the lines.\nAn empty line ends the text"
H_COPY: .string "copy a file\nCOPY file name or COPY file folder"
H_MOVE: .string "rename or move a file\nMOVE file name or MOVE file folder.\nREN does the same"
H_REN:  .string "-\nthe same as MOVE"
H_DEL:  .string "delete a file\nDEL file, or DEL folder if it is empty.\nFiles of the system are protected"
H_MKDIR: .string "make a folder\nMKDIR folder"
H_LOAD: .string "check a program\nLOAD file.APP reads its header and says\nhow big it is. RUN then starts it"
H_RUN:  .string "start a program\nRUN name, or only the name. It is looked\nfor here and in the program folders.\nWhat follows the name goes to it"
H_GAMES: .string "list the games"
H_PS:   .string "list the processes\nOne of them runs, the others are\nsuspended on the disk"
H_KILL: .string "end a process\nKILL number. PS lists them"
H_HISTORY: .string "commands typed before\nHISTORY lists them, HISTORY CLEAR\nforgets them, HISTORY 50 keeps 50 (at\nmost 100). !! repeats the last one and\n!7 number 7. Ctrl+R searches"
H_MEM:  .string "how memory is used"
H_CPU:  .string "about the processor"
H_FREE: .string "space on the disk"
H_SYSINFO: .string "about this computer"
H_DUMP: .string "look at memory\nDUMP 4000 shows 128 bytes from 4000.\nThe addresses are hexadecimal"
H_DATE: .string "time and date"
H_ECHO: .string "print its arguments"
H_CLS:  .string "clear the screen\nCtrl+L does it too"
H_VER:  .string "version of the system"
H_ALIAS: .string "own names for commands\nALIAS G=RUN SNAKE makes G a command,\nALIAS G= takes it away. ALIAS alone\nlists them"
H_SET:  .string "variables\nSET WORK=/DOCUMENTS, then DIR $WORK.\nSET WORK= takes it away, SET alone\nlists them. $$ is a single $"
H_EXIT: .string "close the terminal"

PLACES: .word T_P1, T_P0, T_P2, T_P3, T_P4, T_P5, T_P6, 0
T_P0:   .string "/PROGRAMS"
T_P1:   .string "/SYSTEM/BIN"
T_P2:   .string "/PROGRAMS/UTILITIES"
T_P3:   .string "/PROGRAMS/EDITORS"
T_GAMES:
T_P4:   .string "/PROGRAMS/GAMES"
T_P5:   .string "/PROGRAMS/DEMOS"
T_P6:   .string "/PROGRAMS/CLASSIC"

KINDS:  .word T_K1, T_K2, T_K3, T_K4, T_K5, T_K6, T_K7, T_K8
T_K1:   .string "folder"
T_K2:   .string "program"
T_K3:   .string "text"
T_K4:   .string "picture"
T_K5:   .string "data"
T_K6:   .string "table"
T_K7:   .string "records"
T_K8:   .string "song"
STATES: .word T_S1, T_S2, T_S3, T_S4
T_S1:   .string "running"
T_S2:   .string "suspended"
T_S3:   .string "waiting"
T_S4:   .string "starting"
CRASHES: .word T_C8, T_C9, T_C10, T_C11, T_C12, T_C13, T_C13, T_C13, T_C16
T_C8:   .string "divided by zero"
T_C9:   .string "used an instruction\nthat does not exist"
T_C10:  .string "used a wrong address"
T_C11:  .string "filled its stack"
T_C12:  .string "took too much off its\nstack"
T_C13:  .string "failed"
T_C16:  .string "is damaged on the disk"
MONTHS: .word 31, T_M1, 28, T_M2, 31, T_M3, 30, T_M4, 31, T_M5, 30, T_M6, 31, T_M7, 31, T_M8, 30, T_M9, 31, T_M10, 30, T_M11, 31, T_M12
T_M1:   .string "January"
T_M2:   .string "February"
T_M3:   .string "March"
T_M4:   .string "April"
T_M5:   .string "May"
T_M6:   .string "June"
T_M7:   .string "July"
T_M8:   .string "August"
T_M9:   .string "September"
T_M10:  .string "October"
T_M11:  .string "November"
T_M12:  .string "December"

T_HELLO: .string "V16/OS terminal. HELP lists the commands.\n\n"
T_HISTORY: .string "/SYSTEM/CONFIG/HISTORY.TXT"
T_NOTES: .string "/PROGRAMS/EDITORS/NOTES.APP"
T_APP:  .string ".APP"
T_EMPTY: .string ""
T_CTRLC: .string "^C\n"
T_NOEVENT: .string "No such command in the history"
T_DEFS: .string "/SYSTEM/CONFIG/TERMINAL.TXT"
T_TOOLONG: .string "The line gets too long"
T_DEFINE: .string "It is NAME=text, with letters and digits\nin the name, 12 at most, and no space\nbefore the ="
T_DEFFULL: .string "There is no more room. Take one away"
T_NODEF: .string "There is none with this name"
T_UNKNOWN: .string ": no such command or program"
T_CANNOT: .string "This is not a program, or 8 are open"
T_LONGARG: .string "At most 39 characters may follow the\nname of a program"
T_CRASH: .string "The program "
T_AT:   .string "\nat address "
T_HELP2: .string "\nHELP command says more.\nAny other word starts a program: try\nGAMES, then for example TETRIS\n"
T_NOCOMMAND: .string "There is no such command"
T_VER:  .string "V16/OS 1.0 on a V16 processor\n"
T_SYS1: .string "16-bit processor, 8 registers\n64 KB memory, 128 KB video memory\n1 MB disk, "
T_SYS2: .string " devices, 256 x 192 dots\n"
T_FREE: .string " KB free on the disk\n"
T_CPU1: .string "V16, 8 registers of 16 bits\nCycles since power-on: "
T_CPU2: .string " hex\n"
T_MEM1: .string "0000-001F  vectors\n0100-2FFF  kernel\n3000-3FFF  data of the kernel\n4000-EBBF  the running program, 21,984 words\nEBC0-EBFF  reserve for traps\nEC00-EFFF  stack\nF000-FFFF  text memory and devices\n"
T_MEM2: .string " of 8 processes are open. Those that do\nnot run are kept on the disk\n"
T_DIR1: .string " items, "
T_DIR2: .string " KB\n"
T_DAYS: .string " d ago"
T_NOFILE: .string "There is no such file"
T_NOFOLDER: .string "There is no such folder"
T_NONAME: .string "Something is missing. Try HELP and the\nname of the command"
T_NOTEXT: .string "This file is not a text"
T_LOAD1: .string "\n"
T_LOAD2: .string " words of code, "
T_LOAD3: .string " words in\nmemory. RUN starts it\n"
T_SAVE: .string "Type the text. An empty line ends it.\n"
T_SAVED: .string "Saved\n"
T_CANNOTW: .string "This cannot be written: the name is taken,\nprotected, or its folder does not exist"
T_CANNOTD: .string "This cannot be deleted: it is protected,\nin use, or a folder that is not empty"
T_CANNOTK: .string "Only a suspended process can be ended"
T_FULL: .string "The disk is full"
T_DUMP: .string "DUMP shows memory below EF80"
T_PS:   .string " #  program       state      bytes\n"
T_HIS1: .string "The last "
T_HIS2: .string " commands are kept\n"
T_HIS3: .string "HISTORY, HISTORY CLEAR or HISTORY number"
T_DATE1: .string ", "

LEN:    .space 1                        ; the line that is being typed
CUR:    .space 1
OLDLEN: .space 1
SX:     .space 1
SY:     .space 1
BLINK:  .space 1
NAMEAT: .space 1
NAMELEN: .space 1
MATCHES: .space 1
LISTING: .space 1
KIND:   .space 1
FIRSTAT: .space 1
SAVING: .space 1
SEARCH: .space 8
COMMON: .space 14
LOADED: .space 128
LINE:   .space 124
PARTIAL: .space 124
WORD:   .space 124
WORK:   .space 260
EBUF:   .space 32
BLOCK:  .space 256
DEFAT:  .space 1
DNAME:  .space 14
DEFS:   .space DMOST
HBUF:   .space HSIZE
