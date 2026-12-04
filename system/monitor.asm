;! title: V16 monitor
;! about: The operating software of the V16 computer: boot, commands, program loading and services.

; ------------------------------------------------------------
; Services for programs. Registers keep their values except R0.
;
;   INT 0   print the character in R1 (10 starts a new line, 8 erases)
;   INT 1   print the text at R1, which ends with 0
;   INT 2   print R1 as a decimal number
;   INT 3   clear the screen
;   INT 4   wait for a key; R0 = its code
;   INT 5   read a line into R1, at most R2 characters; R0 = its length
;   INT 6   read file: name at R1, to address R2, at most R3 words;
;           R0 = words read, or 0xFFFF if there is no such file
;   INT 7   write text file: name at R1, from address R2, R3 words;
;           R0 = 0, or 0xFFFF if the disk is full or the file is a program
;
; A program is loaded at 0x4000 and returns with RET.
; ------------------------------------------------------------

        .equ KEY_STATUS,   0xF800
        .equ KEY_DATA,     0xF802
        .equ VIDEO_MODE,   0xF810
        .equ CURSOR,       0xF812
        .equ TIMER_PERIOD, 0xF822
        .equ HOURS,        0xF826
        .equ MINUTES,      0xF828
        .equ SECONDS,      0xF82A
        .equ TONE,         0xF830
        .equ LENGTH,       0xF832
        .equ DISK_BLOCK,   0xF840
        .equ DISK_WORD,    0xF842
        .equ DISK_DATA,    0xF844
        .equ IRQ_ENABLE,   0xF860
        .equ IRQ_DONE,     0xF864
        .equ MACHINE,      0xF870
        .equ DEVICES,      0xF872
        .equ CODE_BASE,    0xF874
        .equ CODE_END,     0xF876
        .equ SCREEN,       0xFC00
        .equ MONITOR_HERE, 0x0020       ; 1 tells a program that it may return
        .equ APP,          0x4000

        .equ GREY,   0x0700             ; colours of text, ready to combine with a character
        .equ LIME,   0x0A00
        .equ CYAN,   0x0B00
        .equ RED,    0x0C00
        .equ YELLOW, 0x0E00
        .equ WHITE,  0x0F00

        .vector 0, S_PUTC
        .vector 1, S_PUTS
        .vector 2, S_PUTN
        .vector 3, S_CLS
        .vector 4, S_KEY
        .vector 5, S_LINE
        .vector 6, S_READ
        .vector 7, S_WRITE

; ============================================================ boot

START:  LOADI R1, 1
        STORE R1, [MONITOR_HERE]
        STORE R1, [VIDEO_MODE]
        CALL  QUIET
        LOADI R1, 880                   ; a beep: the processor and the sound device are alive
        STORE R1, [TONE]
        LOADI R1, 70
        STORE R1, [LENGTH]
        LOADI R1, GREY
        STORE R1, [COLOUR]
        CALL  CLS

        LOADI R1, CYAN
        STORE R1, [COLOUR]
        LOADI R1, T_TITLE
        CALL  PUTS
        LOADI R1, GREY
        STORE R1, [COLOUR]
        LOADI R1, T_RAM
        CALL  PUTS
        CALL  RAMTEST
        CALL  C_DEVICES
        CALL  COUNT                     ; files on the disk
        MOV   R1, R0
        CALL  PUTN
        LOADI R1, T_READY
        CALL  PUTS

; ============================================================ commands

PROMPT: LOADI R1, LIME
        STORE R1, [COLOUR]
        LOADI R1, T_PROMPT
        CALL  PUTS
        LOADI R1, WHITE
        STORE R1, [COLOUR]
        LOADI R1, LINE
        LOADI R2, 29
        CALL  GETLINE
        LOADI R1, GREY
        STORE R1, [COLOUR]
        LOADI R6, LINE                  ; R6: where we are in the line
        CALL  WORD
        LOAD  R1, [NAME]
        CMP   R1, 0
        JZ    PROMPT

        LOADI R5, TABLE                 ; is it a command of the monitor?
FINDC:  LOAD  R1, [R5]
        CMP   R1, 0
        JZ    LAUNCH
        MOV   R1, R5
        CALL  SAME
        JZ    FOUNDC
        ADD   R5, R5, 18
        JMP   FINDC
FOUNDC: LOADI R1, PROMPT                ; where the command will return to
        PUSH  R1
        LOAD  R1, [R5+16]               ; a jump to an address held in memory:
        PUSH  R1                        ; push it, then return to it
        RET

; ------------------------------------------------------------ start a program from the disk

LAUNCH: CALL  FIND
        CMP   R0, 0
        JZ    UNKNOWN
        LOAD  R1, [F_TYPE]
        CMP   R1, 1
        JNZ   NOTPROG
        LOADI R2, APP
        STORE R2, [CODE_BASE]
        STORE R2, [CODE_END]            ; window closed: the memory can be written
        SHL   R1, R0, 4
        STORE R1, [DISK_BLOCK]
        LOAD  R3, [F_LEN]
COPY:   LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        DEC   R3
        JNZ   COPY
        LOAD  R1, [F_CODE]
        SHL   R1, 1
        ADD   R1, R1, APP
        STORE R1, [CODE_END]            ; window open: now it is a program
        CALL  APP

        LOADI R1, APP                   ; back again: tidy up after it
        STORE R1, [CODE_END]
        CALL  QUIET
        LOADI R1, GREY
        STORE R1, [COLOUR]
        LOAD  R1, [VIDEO_MODE]
        CMP   R1, 1
        JZ    PROMPT
        LOADI R1, 1
        STORE R1, [VIDEO_MODE]
        CALL  CLS
        JMP   PROMPT

NOTPROG: LOADI R1, T_TEXT
        CALL  PUTS
        JMP   PROMPT

UNKNOWN: LOADI R1, RED
        STORE R1, [COLOUR]
        LOADI R1, T_WHAT
        CALL  PUTS
        LOADI R1, NAME
        CALL  PUTNAME
        CALL  NEWLINE
        JMP   PROMPT

; ------------------------------------------------------------ HELP

C_HELP: LOADI R1, T_HELP
        JMP   PUTS                      ; its RET returns for us

; ------------------------------------------------------------ CLS, REBOOT, TIME

C_REBOOT: POP R1                        ; drop the return address
        JMP   START

C_TIME: LOAD  R1, [HOURS]
        CALL  PUT2
        LOADI R1, ':'
        CALL  PUTC
        LOAD  R1, [MINUTES]
        CALL  PUT2
        LOADI R1, ':'
        CALL  PUTC
        LOAD  R1, [SECONDS]
        CALL  PUT2
        JMP   NEWLINE

; ------------------------------------------------------------ DEVICES

C_DEVICES: LOAD R1, [MACHINE]
        CMP   R1, 0x5616
        JNZ   DEV3
        LOAD  R4, [DEVICES]             ; one bit for each device
        LOADI R5, T_DEVS
        LOADI R6, 0
DEV1:   MOV   R1, R5
        CALL  PUTS
        ADD   R5, R5, 20                ; the names are ten words each
        LOADI R1, T_OK
        SHR   R4, 1                     ; next bit into C
        JC    DEV2
        LOADI R1, T_NONE
DEV2:   CALL  PUTS
        INC   R6
        AND   R1, R6, 1
        JNZ   DEV4
        CALL  NEWLINE
DEV4:   CMP   R6, 8
        JC    DEV1
DEV3:   RET

; ------------------------------------------------------------ FILES

C_FILES: LOADI R4, 1                    ; slot
        LOADI R5, 0                     ; files printed
FILE1:  CALL  ENTRY
        LOAD  R1, [F_TYPE]
        CMP   R1, 0
        JZ    FILE3
        LOADI R2, WHITE                 ; programs white, text cyan
        CMP   R1, 1
        JZ    FILE2
        LOADI R2, CYAN
FILE2:  STORE R2, [COLOUR]
        LOADI R1, F_NAME
        CALL  PUTNAME
        LOADI R1, GREY
        STORE R1, [COLOUR]
        LOAD  R1, [F_LEN]
        CALL  PUT5
        INC   R5
        AND   R1, R5, 1
        JZ    FILE4
        LOADI R1, T_GAP
        CALL  PUTS
        JMP   FILE3
FILE4:  CALL  NEWLINE
FILE3:  INC   R4
        CMP   R4, 16
        JNZ   FILE1
        AND   R1, R5, 1
        JNZ   NEWLINE
        RET

; ------------------------------------------------------------ TYPE name, DELETE name

C_TYPE: CALL  WORD
        CALL  FIND
        CMP   R0, 0
        JZ    NOFILE
        LOAD  R1, [F_TYPE]
        CMP   R1, 2
        JNZ   NOFILE
        SHL   R1, R0, 4
        STORE R1, [DISK_BLOCK]
        LOAD  R2, [F_LEN]
        CMP   R2, 0
        JZ    NEWLINE
TYPE1:  LOAD  R1, [DISK_DATA]
        CALL  PUTC
        DEC   R2
        JNZ   TYPE1
        JMP   NEWLINE

C_DELETE: CALL WORD
        CALL  FIND
        CMP   R0, 0
        JZ    NOFILE
        LOADI R1, 0
        STORE R1, [DISK_BLOCK]
        SHL   R1, R0, 4
        ADD   R1, R1, 8
        STORE R1, [DISK_WORD]
        LOADI R1, 0
        STORE R1, [DISK_DATA]
        RET
NOFILE: LOADI R1, T_NOFILE
        JMP   PUTS

; ------------------------------------------------------------ MEM

C_MEM:  LOADI R5, T_MEM
        LOADI R4, 5                     ; lines: text, first address, last address
MEM1:   LOAD  R1, [R5]
        CALL  PUTH
        LOADI R1, '-'
        CALL  PUTC
        LOAD  R1, [R5+2]
        CALL  PUTH
        ADD   R1, R5, 4
        CALL  PUTS
        CALL  NEWLINE
        ADD   R5, R5, 28
        DEC   R4
        JNZ   MEM1
        RET

; ------------------------------------------------------------ DUMP address

C_DUMP: CALL  WORD
        LOADI R2, NAME                  ; hexadecimal digits to a number in R5
        LOADI R5, 0
DUMP1:  LOAD  R1, [R2]
        CMP   R1, 0
        JZ    DUMP3
        SUB   R1, R1, '0'
        JC    DUMP9
        CMP   R1, 10
        JC    DUMP2
        SUB   R1, R1, 7
        CMP   R1, 10
        JC    DUMP9
        CMP   R1, 16
        JNC   DUMP9
DUMP2:  SHL   R5, 4
        OR    R5, R5, R1
        ADD   R2, R2, 2
        CMP   R2, NAME+16
        JNZ   DUMP1
DUMP3:  AND   R5, R5, 0xFFFE
        LOADI R4, 8                     ; eight lines of four words
DUMP4:  LOADI R1, CYAN
        STORE R1, [COLOUR]
        MOV   R1, R5
        CALL  PUTH
        LOADI R1, GREY
        STORE R1, [COLOUR]
        LOADI R3, 4
DUMP5:  LOADI R1, ' '
        CALL  PUTC
        LOAD  R1, [R5]
        CALL  PUTH
        ADD   R5, R5, 2
        DEC   R3
        JNZ   DUMP5
        CALL  NEWLINE
        DEC   R4
        JNZ   DUMP4
        RET
DUMP9:  LOADI R1, T_HEX
        JMP   PUTS

; ============================================================ services

S_PUTC: CALL  PUTC
        IRET
S_PUTS: CALL  PUTS
        IRET
S_PUTN: CALL  PUTN
        IRET
S_CLS:  CALL  CLS
        IRET
S_KEY:  CALL  GETKEY
        IRET
S_LINE: CALL  GETLINE
        IRET

S_READ: PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R6
        MOV   R6, R1
        CALL  WORD
        CALL  FIND
        CMP   R0, 0
        JZ    READ9
        SHL   R1, R0, 4
        STORE R1, [DISK_BLOCK]
        LOAD  R0, [F_LEN]
        CMP   R0, R3
        JC    READ1
        MOV   R0, R3                    ; only as much as fits
READ1:  MOV   R3, R0
        JMP   READ3
READ2:  LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        DEC   R3
READ3:  CMP   R3, 0
        JNZ   READ2
        JMP   READ4
READ9:  LOADI R0, 0xFFFF
READ4:  POP   R6
        POP   R3
        POP   R2
        POP   R1
        IRET

S_WRITE: PUSH R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        PUSH  R6
        MOV   R6, R1
        CALL  WORD
        LOAD  R1, [NAME]                ; a file needs a name
        CMP   R1, 0
        JZ    WRITE9
        CALL  FIND
        CMP   R0, 0
        JZ    WRITE1
        LOAD  R1, [F_TYPE]
        CMP   R1, 1
        JZ    WRITE9                    ; never over a program
        JMP   WRITE3
WRITE1: LOADI R4, 1                     ; the first free slot
WRITE2: CALL  ENTRY
        MOV   R0, R4
        LOAD  R1, [F_TYPE]
        CMP   R1, 0
        JZ    WRITE3
        INC   R4
        CMP   R4, 16
        JNZ   WRITE2
        JMP   WRITE9
WRITE3: LOADI R1, 0                     ; directory entry: name, type, length, no code
        STORE R1, [DISK_BLOCK]
        SHL   R1, R0, 4
        STORE R1, [DISK_WORD]
        LOADI R4, NAME
WRITE4: LOAD  R1, [R4]
        STORE R1, [DISK_DATA]
        ADD   R4, R4, 2
        CMP   R4, NAME+16
        JNZ   WRITE4
        LOADI R1, 2
        STORE R1, [DISK_DATA]
        STORE R3, [DISK_DATA]
        LOADI R1, 0
        STORE R1, [DISK_DATA]
        SHL   R1, R0, 4                 ; then the text itself
        STORE R1, [DISK_BLOCK]
        JMP   WRITE6
WRITE5: LOAD  R1, [R2]
        STORE R1, [DISK_DATA]
        ADD   R2, R2, 2
        DEC   R3
WRITE6: CMP   R3, 0
        JNZ   WRITE5
        LOADI R0, 0
        JMP   WRITE7
WRITE9: LOADI R0, 0xFFFF
WRITE7: POP   R6
        POP   R4
        POP   R3
        POP   R2
        POP   R1
        IRET

; ============================================================ disk

; ENTRY: read directory entry R4 into F_NAME, F_TYPE, F_LEN and F_CODE.
ENTRY:  PUSH  R1
        PUSH  R2
        LOADI R1, 0
        STORE R1, [DISK_BLOCK]
        SHL   R1, R4, 4
        STORE R1, [DISK_WORD]
        LOADI R2, F_NAME
ENTRY1: LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        CMP   R2, F_NAME+22             ; 8 characters, type, length, code
        JNZ   ENTRY1
        POP   R2
        POP   R1
        RET

; FIND: R0 = slot of the file called NAME, or 0. Leaves its entry in F_...
FIND:   PUSH  R1
        PUSH  R4
        LOADI R4, 1
FIND1:  CALL  ENTRY
        LOAD  R1, [F_TYPE]
        CMP   R1, 0
        JZ    FIND2
        LOADI R1, F_NAME
        CALL  SAME
        JZ    FIND3
FIND2:  INC   R4
        CMP   R4, 16
        JNZ   FIND1
        LOADI R4, 0
FIND3:  MOV   R0, R4
        POP   R4
        POP   R1
        RET

; COUNT: R0 = number of files
COUNT:  LOADI R0, 0
        LOADI R4, 1
COUNT1: CALL  ENTRY
        LOAD  R1, [F_TYPE]
        CMP   R1, 0
        JZ    COUNT2
        INC   R0
COUNT2: INC   R4
        CMP   R4, 16
        JNZ   COUNT1
        RET

; ============================================================ words and names

; WORD: copy the next word at R6, in capitals, into NAME (8 characters, filled with 0).
WORD:   PUSH  R1
        PUSH  R2
        LOADI R2, NAME
        LOADI R1, 0
WORD1:  STORE R1, [R2]
        ADD   R2, R2, 2
        CMP   R2, NAME+16
        JNZ   WORD1
WORD2:  LOAD  R1, [R6]                  ; skip spaces
        CMP   R1, ' '
        JNZ   WORD3
        ADD   R6, R6, 2
        JMP   WORD2
WORD3:  LOADI R2, NAME
WORD4:  LOAD  R1, [R6]
        CMP   R1, ' '+1
        JC    WORD7                     ; a space or the end
        CMP   R1, 'a'
        JC    WORD5
        CMP   R1, 'z'+1
        JNC   WORD5
        SUB   R1, R1, 32
WORD5:  CMP   R2, NAME+16
        JNC   WORD6                     ; longer than a name: ignore the rest
        STORE R1, [R2]
        ADD   R2, R2, 2
WORD6:  ADD   R6, R6, 2
        JMP   WORD4
WORD7:  POP   R2
        POP   R1
        RET

; SAME: Z = 1 if the eight words at R1 equal NAME.
SAME:   PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        LOADI R2, NAME
SAME1:  LOAD  R3, [R1]
        LOAD  R4, [R2]
        CMP   R3, R4
        JNZ   SAME2
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        CMP   R2, NAME+16
        JNZ   SAME1                     ; falls through with Z = 1
SAME2:  POP   R4
        POP   R3
        POP   R2
        POP   R1
        RET

; ============================================================ keyboard

; GETKEY: wait for a key; R0 = its code.
GETKEY: LOAD  R0, [KEY_STATUS]
        AND   R0, R0, 1
        JZ    GETKEY
        LOAD  R0, [KEY_DATA]
        RET

; GETLINE: read a line into R1, at most R2 characters. R0 = length.
; The up arrow on an empty line brings back what the buffer held before.
GETLINE: PUSH R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        MOV   R3, R1                    ; R3: where the next character goes
        MOV   R4, R1                    ; R4: start of the buffer
        SHL   R2, 1
        ADD   R2, R2, R4                ; R2: end of the buffer
LINE1:  CALL  GETKEY
        CMP   R0, 10
        JZ    LINE5
        CMP   R0, 8
        JZ    LINE3
        CMP   R0, 1
        JZ    LINE4
        CMP   R0, ' '
        JC    LINE1                     ; other keys have no character
        CMP   R3, R2
        JZ    LINE1                     ; full
        STORE R0, [R3]
        ADD   R3, R3, 2
        MOV   R1, R0
        CALL  PUTC
        JMP   LINE1
LINE3:  CMP   R3, R4
        JZ    LINE1
        SUB   R3, R3, 2
        LOADI R1, 8
        CALL  PUTC
        JMP   LINE1
LINE4:  CMP   R3, R4
        JNZ   LINE1
LINE6:  CMP   R3, R2
        JZ    LINE1
        LOAD  R1, [R3]
        CMP   R1, 0
        JZ    LINE1
        CALL  PUTC
        ADD   R3, R3, 2
        JMP   LINE6
LINE5:  LOADI R1, 0
        STORE R1, [R3]
        LOADI R1, 10
        CALL  PUTC
        SUB   R0, R3, R4
        SHR   R0, 1
        POP   R4
        POP   R3
        POP   R2
        POP   R1
        RET

; ============================================================ screen

; PUTC: print the character in R1.
PUTC:   PUSH  R1
        PUSH  R2
        PUSH  R3
        LOAD  R2, [POS]                 ; cell number, 0 to 511
        CMP   R1, 10
        JZ    PUTC2
        CMP   R1, 8
        JZ    PUTC1
        LOAD  R3, [COLOUR]
        OR    R1, R1, R3
        SHL   R3, R2, 1
        STORE R1, [R3+SCREEN]
        INC   R2
        JMP   PUTC3
PUTC1:  CMP   R2, 0                     ; backspace
        JZ    PUTC4
        DEC   R2
        SHL   R3, R2, 1
        LOADI R1, GREY+' '
        STORE R1, [R3+SCREEN]
        JMP   PUTC4
PUTC2:  ADD   R2, R2, 32                ; new line
        AND   R2, R2, 0xFFE0
PUTC3:  CMP   R2, 512
        JC    PUTC4
        CALL  SCROLL
        SUB   R2, R2, 32
PUTC4:  STORE R2, [POS]
        OR    R2, R2, 0x8000
        STORE R2, [CURSOR]
        POP   R3
        POP   R2
        POP   R1
        RET

; SCROLL: move every line up by one and clear the last.
SCROLL: PUSH  R1
        PUSH  R2
        LOADI R1, SCREEN+64
SCR1:   LOAD  R2, [R1]
        STORE R2, [R1-64]
        ADD   R1, R1, 2                 ; the screen ends where the address wraps to 0
        JNZ   SCR1
        LOADI R1, SCREEN+960
        LOADI R2, GREY+' '
SCR2:   STORE R2, [R1]
        ADD   R1, R1, 2
        JNZ   SCR2
        POP   R2
        POP   R1
        RET

CLS:    PUSH  R1
        PUSH  R2
        LOADI R1, SCREEN
        LOADI R2, GREY+' '
CLS1:   STORE R2, [R1]
        ADD   R1, R1, 2
        JNZ   CLS1
        LOADI R1, 0
        STORE R1, [POS]
        LOADI R1, 0x8000
        STORE R1, [CURSOR]
        POP   R2
        POP   R1
        RET

NEWLINE: PUSH R1
        LOADI R1, 10
        CALL  PUTC
        POP   R1
        RET

; PUTS: print the text at R1.
PUTS:   PUSH  R1
        PUSH  R2
        MOV   R2, R1
PUTS1:  LOAD  R1, [R2]
        CMP   R1, 0
        JZ    PUTS2
        CALL  PUTC
        ADD   R2, R2, 2
        JMP   PUTS1
PUTS2:  POP   R2
        POP   R1
        RET

; PUTNAME: print the file name at R1, always 8 characters wide.
PUTNAME: PUSH R1
        PUSH  R2
        PUSH  R3
        MOV   R2, R1
        LOADI R3, 8
NAME1:  LOAD  R1, [R2]
        CMP   R1, 0
        JNZ   NAME2
        LOADI R1, ' '
NAME2:  CALL  PUTC
        ADD   R2, R2, 2
        DEC   R3
        JNZ   NAME1
        POP   R3
        POP   R2
        POP   R1
        RET

; PUTN: print R1 in decimal.
PUTN:   PUSH  R1
        PUSH  R2
        PUSH  R3
        LOADI R3, 0
PUTN1:  MOD   R2, R1, 10                ; digits come out last first, so keep them on the stack
        PUSH  R2
        INC   R3
        DIV   R1, R1, 10
        JNZ   PUTN1
PUTN2:  POP   R1
        ADD   R1, R1, '0'
        CALL  PUTC
        DEC   R3
        JNZ   PUTN2
        POP   R3
        POP   R2
        POP   R1
        RET

; PUT5: print R1 in decimal, five characters wide.
PUT5:   PUSH  R1
        PUSH  R2
        MOV   R2, R1
        LOADI R1, ' '
        CMP   R2, 10000
        JNC   PUT51
        CALL  PUTC
        CMP   R2, 1000
        JNC   PUT51
        CALL  PUTC
        CMP   R2, 100
        JNC   PUT51
        CALL  PUTC
        CMP   R2, 10
        JNC   PUT51
        CALL  PUTC
PUT51:  MOV   R1, R2
        CALL  PUTN
        POP   R2
        POP   R1
        RET

; PUT2: print R1 as two decimal digits.
PUT2:   PUSH  R1
        PUSH  R2
        MOV   R2, R1
        DIV   R1, R2, 10
        ADD   R1, R1, '0'
        CALL  PUTC
        MOD   R1, R2, 10
        ADD   R1, R1, '0'
        CALL  PUTC
        POP   R2
        POP   R1
        RET

; PUTH: print R1 as four hexadecimal digits.
PUTH:   PUSH  R1
        PUSH  R2
        PUSH  R3
        MOV   R2, R1
        LOADI R3, 4
PUTH1:  SHR   R1, R2, 12
        CMP   R1, 10
        JC    PUTH2
        ADD   R1, R1, 7
PUTH2:  ADD   R1, R1, '0'
        CALL  PUTC
        SHL   R2, 4
        DEC   R3
        JNZ   PUTH1
        POP   R3
        POP   R2
        POP   R1
        RET

; ============================================================ hardware

; QUIET: no sound, no alarms, no interrupts, no waiting keys.
QUIET:  LOADI R1, 0
        STORE R1, [IRQ_ENABLE]
        STORE R1, [IRQ_DONE]
        STORE R1, [TIMER_PERIOD]
        STORE R1, [LENGTH]
QUIET1: LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JNZ   QUIET1
        RET

; RAMTEST: write and read back every eighth word from 0x4000 up to the stack.
RAMTEST: LOADI R1, APP
RAM1:   STORE R1, [R1]
        ADD   R1, R1, 16
        CMP   R1, 0xEB00
        JC    RAM1
        LOADI R1, APP
RAM2:   LOAD  R2, [R1]
        CMP   R2, R1
        JNZ   RAM3
        ADD   R1, R1, 16
        CMP   R1, 0xEB00
        JC    RAM2
        LOADI R1, T_OK
        CALL  PUTS
        JMP   NEWLINE
RAM3:   CALL  PUTH                      ; the address that failed
        JMP   NEWLINE

; ============================================================ data

        .data
COLOUR: .word GREY                      ; of the next character
POS:    .word 0                         ; its cell
LINE:   .space 32
NAME:   .space 8
F_NAME: .space 8                        ; the directory entry read last
F_TYPE: .word 0
F_LEN:  .word 0
F_CODE: .word 0

; Commands: name in eight words, then the address of its routine
TABLE:  .word 'H','E','L','P',0,0,0,0, C_HELP
        .word 'F','I','L','E','S',0,0,0, C_FILES
        .word 'T','Y','P','E',0,0,0,0, C_TYPE
        .word 'D','E','L','E','T','E',0,0, C_DELETE
        .word 'D','E','V','I','C','E','S',0, C_DEVICES
        .word 'M','E','M',0,0,0,0,0, C_MEM
        .word 'D','U','M','P',0,0,0,0, C_DUMP
        .word 'T','I','M','E',0,0,0,0, C_TIME
        .word 'C','L','S',0,0,0,0,0, CLS
        .word 'R','E','B','O','O','T',0,0, C_REBOOT
        .word 0

T_TITLE: .string "V16 COMPUTER\n"
T_RAM:  .string "MEMORY   "
T_OK:   .string "OK   "
T_NONE: .string "NONE "
T_DEVS: .string "KEYBOARD "
        .string "VIDEO    "
        .string "TIMER    "
        .string "SOUND    "
        .string "DISK     "
        .string "RANDOM   "
        .string "IRQ      "
        .string "SYSTEM   "
T_READY: .string " FILES ON DISK\n\nTYPE HELP OR THE NAME OF A FILE\n"
T_PROMPT: .string "> "
T_WHAT: .string "NOTHING IS CALLED "
T_TEXT: .string "THAT IS TEXT. USE TYPE\n"
T_NOFILE: .string "NO SUCH FILE\n"
T_HEX:  .string "DUMP NEEDS AN ADDRESS, LIKE 4000\n"
T_GAP:  .string "    "
T_HELP: .string "FILES        LIST THE DISK\nTYPE NAME    SHOW A TEXT\nDELETE NAME  REMOVE A FILE\nDEVICES      WHAT IS CONNECTED\nMEM          MEMORY MAP\nDUMP 4000    LOOK INTO MEMORY\nTIME  CLS  REBOOT\n\nANY OTHER WORD STARTS THE\nPROGRAM WITH THAT NAME\n"

; Memory map: first address, last address, eleven characters and a 0
T_MEM:  .word 0x0100, 0x1FFF
        .string " MONITOR   "
        .word 0x2000, 0x3FFF
        .string " ITS DATA  "
        .word 0x4000, 0x5FFF
        .string " PROGRAM   "
        .word 0xEC00, 0xEFFF
        .string " STACK     "
        .word 0xF000, 0xFFFF
        .string " DEVICES   "
