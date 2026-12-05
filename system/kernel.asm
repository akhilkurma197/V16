;! title: V16/OS kernel
;! about: Self-test, files, programs, processes and services of the V16 computer. docs/SYSTEM.md describes it.

; ============================================================ hardware

        .equ KEY_STATUS,   0xF800
        .equ KEY_DATA,     0xF802
        .equ FRAMES,       0xF804
        .equ KEY_ASK,      0xF808
        .equ VIDEO_MODE,   0xF810
        .equ CURSOR,       0xF812
        .equ TIMER_PERIOD, 0xF822
        .equ TIMER_DONE,   0xF824
        .equ HOURS,        0xF826
        .equ MINUTES,      0xF828
        .equ DAY,          0xF82C
        .equ TONE,         0xF830
        .equ LENGTH,       0xF832
        .equ VOLUME,       0xF836
        .equ WAVE,         0xF838
        .equ DISK_BLOCK,   0xF840
        .equ DISK_WORD,    0xF842
        .equ DISK_DATA,    0xF844
        .equ RANDOM,       0xF850
        .equ IRQ_ENABLE,   0xF860
        .equ IRQ_DONE,     0xF864
        .equ MACHINE,      0xF870
        .equ DEVICES,      0xF872
        .equ CODE_BASE,    0xF874
        .equ CODE_END,     0xF876
        .equ MOUSE_STATUS, 0xF880
        .equ MOUSE_EVENT,  0xF888
        .equ SURFACE,      0xF890
        .equ SHOW_ROW,     0xF892
        .equ DRAW_ROW,     0xF894
        .equ GDATA,        0xF896
        .equ GCHAR,        0xF89A
        .equ GSIZE,        0xF89C
        .equ BX,           0xF8A0
        .equ BY,           0xF8A2
        .equ BW,           0xF8A4
        .equ BH,           0xF8A6
        .equ BCOLOUR,      0xF8A8
        .equ BSX,          0xF8AA
        .equ BSY,          0xF8AC
        .equ BCOMMAND,     0xF8AE
        .equ LINE_LOOP,    0xF8C4
        .equ SCENE_KIND,   0xF8D0
        .equ SCENE_AT,     0xF8D2
        .equ PANEL_STATUS, 0xF8B0
        .equ PANEL_DATA,   0xF8B2
        .equ PANEL_LISTEN, 0xF8B4
        .equ PANEL_POST,   0xF8B6
        .equ PANEL_ACTIVE, 0xF8B8

; ============================================================ memory and disk layout

        .equ APP,       0x4000          ; where every program is loaded
        .equ APP_TOP,   0xEBC0          ; 21,984 words. 0xEBC0-0xEBFF is the reserve of the stack for traps
        .equ EXTRA,     0x2000          ; 2,048 more words of data for the one program with flag 4 (SYSTEM.md)
        .equ EXTRA_TOP, 0x3000
        .equ SWAP_MEM,  20480           ; words of memory that fit in blocks 0-79 of a swap area
        .equ SWAP_MORE, 20481
        .equ SWAP_HIGH, 0xE000          ; the memory beyond them, kept in blocks 82-87
        .equ STACKS,    0xEC00          ; 512 words up to 0xF000
        .equ SWAP,      256             ; first disk block of the suspended programs
        .equ SWAP_EACH, 88              ; blocks: 80 memory, 2 stack, 6 old picture and text memory or the rest of memory
        .equ FS,        960             ; first block of the file system
        .equ FS_FAT,    961
        .equ FS_DIR,    968
        .equ FS_BLOCKS, 1088
        .equ FS_DATA,   32
        .equ ENTRIES,   192

; A process is 16 words in PROCS
        .equ P_STATE,   0               ; 0 free, 1 running, 2 suspended, 3 waits for its child, 4 not loaded yet
        .equ P_FILE,    2
        .equ P_SURFACE, 4
        .equ P_PARENT,  6               ; its number plus 1, or 0
        .equ P_SIZE,    8               ; words of memory
        .equ P_CODE,    10              ; address after the code
        .equ P_DEPTH,   12              ; words on its stack
        .equ P_FOLDER,  14              ; its current folder
        .equ P_FLAGS,   16              ; 1 text in the parent's window, 2 is told before it is closed, 4 extra memory
        .equ P_MODE,    18              ; VIDEO_MODE
        .equ P_RESULT,  20              ; what its child returned
        .equ P_TOTAL,   22              ; words in the file after the header
        .equ P_CLOSING, 24              ; it has been asked to close

; A file entry is 32 words: type, parent, 12 of name, first block, length, icon, day, minute, flags
        .equ E_FIRST,   14
        .equ E_LENGTH,  15
        .equ E_DAY,     17
        .equ E_FLAGS,   19

; An open file is 8 words in FILES
        .equ H_OWNER,   0               ; process plus 1, 0 if free
        .equ H_ENTRY,   2
        .equ H_MODE,    4               ; 0 read, 1 write
        .equ H_BLOCK,   6
        .equ H_AT,      8               ; word within the block
        .equ H_LEFT,    10              ; words left to read, or words written

        .vector 0, S_PUTC
        .vector 1, S_PUTS
        .vector 2, S_PUTN
        .vector 3, S_CLS
        .vector 4, S_KEY
        .vector 5, S_LINE
        .vector 6, S_READ
        .vector 7, S_WRITE
        .vector 8, CRASH8
        .vector 9, CRASH9
        .vector 10, CRASH10
        .vector 11, CRASH11
        .vector 12, CRASH12
        .vector 14, PANEL
        .vector 15, SYS

; ============================================================ power-on self-test

START:  LOADI R1, 1
        STORE R1, [PANEL_POST]
        STORE R1, [0x0020]              ; programs may return
        LOADI R1, 3
        STORE R1, [VIDEO_MODE]
        LOADI R1, 0xFFFF
        STORE R1, [CURRENT]
        LOADI R1, 0x0B
        STORE R1, [INK]
        LOADI R1, T_TITLE
        CALL  PUTS
        LOADI R1, 660
        STORE R1, [TONE]
        LOADI R1, 60
        STORE R1, [LENGTH]

        LOADI R1, 2                     ; the processor checks itself
        LOADI R2, T_CPU
        CALL  PHASE
        LOADI R1, 0x1234
        LOADI R2, 0x0FF1
        ADD   R3, R1, R2
        SUB   R3, R3, R2
        MUL   R3, R3, 3
        DIV   R3, R3, 3
        XOR   R3, R3, R1
        JNZ   POSTBAD
        SHL   R3, R1, 4
        SHR   R3, R3, 4
        CMP   R3, 0x0234
        JNZ   POSTBAD
        CALL  OKAY

        LOADI R1, 3                     ; every 16th word of the memory for programs
        LOADI R2, T_MEM
        CALL  PHASE
        LOADI R1, APP
RAM1:   STORE R1, [R1]
        ADD   R1, R1, 32
        CMP   R1, APP_TOP
        JC    RAM1
        LOADI R1, APP
RAM2:   LOAD  R2, [R1]
        CMP   R2, R1
        JNZ   POSTBAD
        ADD   R1, R1, 32
        CMP   R1, APP_TOP
        JC    RAM2
        CALL  OKAY

        LOADI R1, 4
        LOADI R2, T_DEV
        CALL  PHASE
        LOAD  R1, [MACHINE]
        CMP   R1, 0x5616
        JNZ   POSTBAD
        LOAD  R1, [DEVICES]
        CMP   R1, 0x3FFF
        JNZ   POSTBAD
        LOAD  R1, [RANDOM]
        LOAD  R2, [RANDOM]
        CMP   R1, R2
        JZ    POSTBAD
        CALL  OKAY

        LOADI R1, 5                     ; is there a file system?
        LOADI R2, T_DISK
        CALL  PHASE
        LOADI R1, FS
        STORE R1, [DISK_BLOCK]
        LOADI R2, T_MAGIC
MAGIC1: LOAD  R3, [R2]
        CMP   R3, 0
        JZ    MAGIC2
        LOAD  R1, [DISK_DATA]
        CMP   R1, R3
        JNZ   RECOVER
        ADD   R2, R2, 2
        JMP   MAGIC1
MAGIC2: CALL  OKAY

        LOADI R1, 6
        LOADI R2, T_FILES
        CALL  PHASE
        CALL  FREEBLK
        PUSH  R0
        LOADI R4, 0                     ; count the entries in use
        LOADI R1, 1
CNT1:   LOADI R2, 0
        CALL  SEEKE
        LOAD  R3, [DISK_DATA]
        CMP   R3, 0
        JZ    CNT2
        INC   R4
CNT2:   INC   R1
        CMP   R1, ENTRIES
        JNZ   CNT1
        MOV   R1, R4
        CALL  PUTN
        LOADI R1, T_FREE
        CALL  PUTS
        POP   R1
        SHR   R1, 1                     ; blocks of 512 bytes
        CALL  PUTN
        LOADI R1, T_KB
        CALL  PUTS

        LOADI R1, 0x10                  ; ready
        STORE R1, [PANEL_POST]
        LOADI R1, T_READY
        CALL  PUTS
        JMP   IDLE

PHASE:  STORE R1, [PANEL_POST]          ; R1 = code, R2 = text
        LOAD  R1, [FRAMES]              ; 8 pictures long, so that a person can read along
        ADD   R1, R1, 8
PHASE1: LOAD  R3, [FRAMES]
        CMP   R3, R1
        JNZ   PHASE1
        MOV   R1, R2
        JMP   PUTS
OKAY:   LOADI R1, T_OK
        JMP   PUTS

POSTBAD: LOAD R1, [PANEL_POST]
        OR    R1, R1, 0x80
        STORE R1, [PANEL_POST]
        LOADI R1, 0x0C
        STORE R1, [INK]
        LOADI R1, T_BAD
        CALL  PUTS
        HALT

; ------------------------------------------------------------ recovery: the disk has no file system

RECOVER: LOADI R1, 0x85
        STORE R1, [PANEL_POST]
        LOADI R1, 0x0E
        STORE R1, [INK]
        LOADI R1, T_RECOVER
        CALL  PUTS
REC1:   LOAD  R1, [KEY_DATA]
        OR    R1, R1, 32
        CMP   R1, 'f'
        JNZ   REC1
        CALL  FORMAT
        JMP   START

; FORMAT: an empty file system. Uses every register.
FORMAT: LOADI R1, FS_FAT                ; block table: the first 32 are taken, the rest is free
        STORE R1, [DISK_BLOCK]
        LOADI R2, 0
FMT1:   LOADI R1, 0xFFFF
        CMP   R2, FS_DATA
        JC    FMT2
        LOADI R1, 0
FMT2:   STORE R1, [DISK_DATA]
        INC   R2
        CMP   R2, FS_BLOCKS
        JNZ   FMT1
        LOADI R1, FS_DIR
        STORE R1, [DISK_BLOCK]
        LOADI R2, 6144
        LOADI R1, 0
FMT3:   STORE R1, [DISK_DATA]
        DEC   R2
        JNZ   FMT3
        LOADI R2, 0                     ; entry 0 is the root
        CALL  SEEKE
        LOADI R1, 1
        STORE R1, [DISK_DATA]
        LOADI R5, T_FOLDERS
FMT4:   LOAD  R1, [R5]
        CMP   R1, 0
        JZ    FMT5
        MOV   R1, R5
        CALL  K_MKDIR
        ADD   R5, R5, 24
        JMP   FMT4
FMT5:   LOADI R1, FS                    ; last, so that an unfinished disk is not taken for a good one
        STORE R1, [DISK_BLOCK]
        LOADI R2, T_MAGIC
FMT6:   LOAD  R1, [R2]
        CMP   R1, 0
        JZ    FMT7
        STORE R1, [DISK_DATA]
        ADD   R2, R2, 2
        JMP   FMT6
FMT7:   RET

; ============================================================ processes

; No program runs: wait for the front panel. The stack is empty.
IDLE:   LOADI R1, 0xFFFF
        STORE R1, [CURRENT]
        STORE R1, [NEXT]
        LOADI R1, 0
        STORE R1, [PANEL_ACTIVE]
IDLE1:  LOAD  R1, [KEY_DATA]            ; nobody is listening to keys and clicks
        LOAD  R1, [MOUSE_EVENT]
        LOAD  R1, [PANEL_STATUS]
        CMP   R1, 0
        JZ    IDLE1
        CALL  REQUESTS
        LOAD  R1, [NEXT]
        CMP   R1, 0xFFFF
        JZ    IDLE1
        JMP   DISPATCH

; The front panel wants something. This can happen between any two instructions of a program. Inside
; the kernel it is only remembered, except where the kernel says that it is SAFE.
PANEL:  PUSH  R1
        LOAD  R1, [BUSY]
        CMP   R1, 0
        JNZ   PAN1                      ; an alarm handler of the program has interrupted a service
        LOAD  R1, [SP+2]                ; the interrupted instruction
        CMP   R1, APP
        JNC   SWITCH
        CMP   R1, GO1                   ; about to start a program
        JZ    SWITCH
        CMP   R1, GO2
        JZ    SWITCH
        CMP   R1, LEAVE0                ; about to return to one
        JC    PAN1
        CMP   R1, LEAVE2+1
        JC    SWITCH
PAN1:   LOAD  R1, [SAFE]
        CMP   R1, 0
        JNZ   SWITCH
        LOADI R1, 1
        STORE R1, [LATER]
        LOADI R1, 0
        STORE R1, [PANEL_LISTEN]
        STORE R1, [IRQ_DONE]
        POP   R1
        IRET

; The whole state of the program goes onto its own stack: registers, then the device registers in CONTEXT.
SWITCH: LOADI R1, 0
        STORE R1, [PANEL_LISTEN]
        STORE R1, [SAFE]
        STORE R1, [LATER]
        PUSH  R2
        PUSH  R3
        PUSH  R4
        PUSH  R5
        PUSH  R6
        PUSH  R7
        PUSH  R0
        LOADI R2, CONTEXT
SAVE1:  LOAD  R1, [R2]
        CMP   R1, 0
        JZ    SAVE2
        LOAD  R1, [R1]
        PUSH  R1
        ADD   R2, R2, 2
        JMP   SAVE1
SAVE2:  CALL  REQUESTS
        LOAD  R1, [CURRENT]
        LOAD  R2, [NEXT]
        CMP   R1, 0xFFFF
        JZ    DISPATCH                  ; it was closed, and NEXT may be nobody too
        CMP   R1, R2
        JZ    RESTORE                   ; it may go on

; ------------------------------------------------------------ write the program to the disk

        CALL  PROC                      ; R6 = its process
        LOAD  R1, [VIDEO_MODE]
        STORE R1, [R6+P_MODE]
        LOAD  R1, [CURRENT]
        CALL  SWAPSEEK
        LOAD  R3, [R6+P_SIZE]
        CMP   R3, SWAP_MORE
        JC    SAVEM
        LOADI R3, SWAP_MEM
SAVEM:  LOADI R2, APP
        CALL  TODISK
        LOADI R2, 80
        CALL  SWAPPART
        LOADI R2, STACKS
        LOADI R3, 512
        CALL  TODISK
        LOAD  R3, [R6+P_SIZE]           ; a program above 20,480 words keeps the rest of its memory where
        CMP   R3, SWAP_MORE            ; the old picture would go. It draws with the graphics controller.
        JC    SAVEV
        SUB   R3, R3, SWAP_MEM
        LOADI R2, 82
        CALL  SWAPPART
        LOADI R2, SWAP_HIGH
        CALL  TODISK
        JMP   COUNT
SAVEV:  LOAD  R1, [R6+P_MODE]
        CMP   R1, 3
        JZ    COUNT
        LOADI R2, 82
        CALL  SWAPPART
        LOADI R2, 0xF000
        LOADI R3, 1024
        CALL  TODISK
        LOADI R2, 0xFC00
        LOADI R3, 512
        CALL  TODISK

; No instruction reads SP. Taking words off until the stack is empty counts them: one too many
; raises exception 12, and that handler comes back to COUNT2.
COUNT:  LOAD  R1, [R6+P_STATE]
        CMP   R1, 3
        JZ    COUNT0
        LOADI R1, 2
        STORE R1, [R6+P_STATE]
COUNT0: LOADI R1, COUNT2
        STORE R1, [EMPTIED]
        LOADI R3, 0
COUNT1: POP   R1
        INC   R3
        JMP   COUNT1
COUNT2: STORE R3, [R6+P_DEPTH]

; ------------------------------------------------------------ DISPATCH: run process NEXT

DISPATCH: LOADI R1, DISP1               ; nothing on the stack is needed any more
        STORE R1, [EMPTIED]
DISP0:  POP   R1
        JMP   DISP0
DISP1:  LOADI R1, 0
        STORE R1, [BUSY]
        LOADI R1, APP
        STORE R1, [CODE_BASE]
        STORE R1, [CODE_END]            ; program memory can be written
        CALL  QUIET
        LOAD  R1, [NEXT]
        STORE R1, [CURRENT]
        CMP   R1, 0xFFFF
        JZ    IDLE
        CALL  PROC
        LOAD  R2, [R6+P_SURFACE]
        STORE R2, [SURFACE]
        INC   R1
        STORE R1, [PANEL_ACTIVE]
        LOAD  R1, [R6+P_STATE]
        CMP   R1, 4
        JZ    FRESH

; ------------------------------------------------------------ bring a suspended program back

        LOAD  R1, [CURRENT]
        CALL  SWAPSEEK
        LOADI R2, APP
        LOAD  R3, [R6+P_SIZE]
        CMP   R3, SWAP_MORE
        JC    BACKM
        LOADI R3, SWAP_MEM
BACKM:  CALL  FROMDISK
        LOAD  R3, [R6+P_SIZE]
        CMP   R3, SWAP_MORE
        JC    BACKV
        SUB   R3, R3, SWAP_MEM
        LOADI R2, 82
        CALL  SWAPPART
        LOADI R2, SWAP_HIGH
        CALL  FROMDISK
        JMP   BACK1
BACKV:  LOAD  R1, [R6+P_MODE]
        CMP   R1, 3
        JZ    BACK1
        LOADI R2, 82
        CALL  SWAPPART
        LOADI R2, 0xF000
        LOADI R3, 1024
        CALL  FROMDISK
        LOADI R2, 0xFC00
        LOADI R3, 512
        CALL  FROMDISK
BACK1:  LOAD  R3, [R6+P_DEPTH]          ; make the stack as deep as it was, then fill it
        MOV   R4, R3
BACK2:  PUSH  R1
        DEC   R4
        JNZ   BACK2
        LOADI R2, 512
        SUB   R2, R2, R3
        SHR   R1, R2, 8                 ; block and word of its lowest word
        STORE R2, [NUMBER]
        LOADI R2, 80
        ADD   R2, R2, R1
        CALL  SWAPPART
        LOAD  R2, [NUMBER]
        STORE R2, [DISK_WORD]
        SHL   R2, 1
        ADD   R2, R2, STACKS
BACK3:  LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        DEC   R3
        JNZ   BACK3

RESTORE: LOAD R1, [CURRENT]
        CALL  PROC
        LOADI R1, 1
        STORE R1, [R6+P_STATE]
        LOAD  R1, [R6+P_CODE]
        STORE R1, [CODE_END]
        LOADI R2, CONTEXT_END
REST1:  SUB   R2, R2, 2
        POP   R1
        LOAD  R3, [R2]
        STORE R1, [R3]
        CMP   R2, CONTEXT
        JNZ   REST1
        POP   R0
        POP   R7
        POP   R6
        POP   R5
        POP   R4
        POP   R3
        POP   R2
        LOADI R1, 0
        STORE R1, [IRQ_DONE]
        LOADI R1, 1
        STORE R1, [PANEL_LISTEN]
GO2:    JMP   LEAVE1

; ------------------------------------------------------------ load a program from its file

FRESH:  LOAD  R1, [R6+P_FLAGS]
        AND   R1, R1, 1
        JNZ   FRESH1                    ; it goes on writing in its parent's window
        CALL  NEWSURF
FRESH1: LOADI R1, 0x07
        STORE R1, [INK]
        LOAD  R1, [R6+P_FILE]
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOAD  R4, [DISK_DATA]           ; R4: block
        LOADI R5, 16                    ; R5: word within it, after the header
        LOADI R2, APP
        LOAD  R3, [R6+P_TOTAL]
        LOADI R7, 0                     ; R7: sum of all words
        ADD   R1, R4, FS
        STORE R1, [DISK_BLOCK]
        STORE R5, [DISK_WORD]
FRESH2: LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R7, R7, R1
        ADD   R2, R2, 2
        DEC   R3
        JZ    FRESH4
        INC   R5
        CMP   R5, 256
        JNZ   FRESH2
        MOV   R1, R4
        CALL  FATGET
        MOV   R4, R0
        ADD   R1, R4, FS
        STORE R1, [DISK_BLOCK]
        LOADI R5, 0
        JMP   FRESH2
FRESH4: LOAD  R3, [R6+P_SIZE]           ; memory that is not in the file starts as 0
        SHL   R3, 1
        ADD   R3, R3, APP
        LOADI R1, 0
FRESH5: CMP   R2, R3
        JZ    FRESH6
        STORE R1, [R2]
        ADD   R2, R2, 2
        JMP   FRESH5
FRESH6: LOAD  R2, [R6+P_FLAGS]          ; and so does its extra memory
        AND   R2, R2, 4
        JZ    FRESH8
        LOADI R2, EXTRA
FRESH7: STORE R1, [R2]
        ADD   R2, R2, 2
        CMP   R2, EXTRA_TOP
        JNZ   FRESH7
FRESH8: LOAD  R1, [R6+P_FILE]
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOAD  R1, [DISK_DATA]
        ADD   R1, R1, FS
        STORE R1, [DISK_BLOCK]
        LOADI R1, 6
        STORE R1, [DISK_WORD]
        LOAD  R1, [DISK_DATA]
        CMP   R1, R7
        JNZ   DAMAGED
        LOAD  R1, [R6+P_CODE]
        STORE R1, [CODE_END]
        LOADI R1, 1
        STORE R1, [R6+P_STATE]
        LOADI R1, RETURNED              ; a program may end with RET
        PUSH  R1
        LOADI R1, 1
        STORE R1, [PANEL_LISTEN]
GO1:    JMP   APP

DAMAGED: LOADI R1, 16
        JMP   CRASH

; NEWSURF: a clean picture for process R6.
NEWSURF: LOADI R1, 3
        STORE R1, [VIDEO_MODE]
        LOADI R1, 0
        STORE R1, [SHOW_ROW]
        STORE R1, [CURSOR]
        STORE R1, [DRAW_ROW]
        STORE R1, [TX]
        STORE R1, [TY]
        STORE R1, [BX]
        STORE R1, [BY]
        STORE R1, [BCOLOUR]
        STORE R1, [LINE_LOOP]
        STORE R1, [SCENE_KIND]
        LOADI R1, 256
        STORE R1, [BW]
        STORE R1, [BH]
        LOADI R1, 1
        STORE R1, [GSIZE]
        STORE R1, [BCOMMAND]
        LOADI R1, 192
        STORE R1, [DRAW_ROW]
        LOADI R1, 1
        STORE R1, [BCOMMAND]
        LOADI R1, 511                   ; the last row holds the colours
        STORE R1, [DRAW_ROW]
        LOADI R2, PALETTE
NEWS1:  LOAD  R1, [R2]
        STORE R1, [GDATA]
        ADD   R2, R2, 2
        CMP   R2, PALETTE+32
        JNZ   NEWS1
        LOADI R1, 0
        STORE R1, [DRAW_ROW]
        RET

; ------------------------------------------------------------ the end of a program

RETURNED: LOADI R1, 0
FINISH: LOADI R2, 0                     ; R1 = result
        STORE R2, [PANEL_LISTEN]
        MOV   R5, R1
        LOAD  R1, [CURRENT]
        CALL  PROC
        LOAD  R7, [R6+P_PARENT]
        LOAD  R4, [R6+P_FLAGS]
        CALL  REMOVE
        LOADI R1, 0xFFFF
        STORE R1, [CURRENT]
        CMP   R7, 0
        JZ    FIN2
        SUB   R1, R7, 1
        CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 0
        JZ    FIN2
        STORE R5, [R6+P_RESULT]
        CMP   R2, 3
        JNZ   FIN1
        LOADI R2, 2
        STORE R2, [R6+P_STATE]
FIN1:   STORE R1, [NEXT]
        LOAD  R2, [TX]                  ; it goes on where the child stopped writing
        STORE R2, [LASTX]
        LOAD  R2, [TY]
        STORE R2, [LASTY]
        JMP   DISPATCH
FIN2:   CALL  ANYONE
        JMP   DISPATCH

; ANYONE: NEXT = some suspended process, the one started last, or 0xFFFF.
ANYONE: LOADI R1, 7
ANY1:   CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 2
        JZ    ANY2
        DEC   R1
        CMP   R1, 0xFFFF
        JNZ   ANY1
ANY2:   STORE R1, [NEXT]
        RET

; REMOVE: process R1 is gone, and its files are closed.
REMOVE: PUSH  R2
        PUSH  R3
        PUSH  R6
        CALL  PROC
        LOADI R2, 0
        STORE R2, [R6+P_STATE]
        LOAD  R3, [R6+P_FLAGS]          ; its extra memory is cleared as it ends: no other program reads what it left
        AND   R3, R3, 4
        JZ    REM0
        LOADI R3, EXTRA
REM9:   STORE R2, [R3]
        ADD   R3, R3, 2
        CMP   R3, EXTRA_TOP
        JNZ   REM9
REM0:   INC   R1
        LOADI R2, FILES
REM1:   LOAD  R3, [R2+H_OWNER]
        CMP   R3, R1
        JNZ   REM2
        LOADI R3, 0
        STORE R3, [R2+H_OWNER]
        LOAD  R3, [R2+H_MODE]
        CMP   R3, 1
        JNZ   REM2
        PUSH  R1                        ; what it has written so far is the file
        PUSH  R2
        LOAD  R3, [R2+H_LEFT]
        LOAD  R1, [R2+H_ENTRY]
        LOADI R2, E_LENGTH
        CALL  SEEKE
        STORE R3, [DISK_DATA]
        POP   R2
        POP   R1
REM2:   ADD   R2, R2, 16
        CMP   R2, FILES+128
        JNZ   REM1
        DEC   R1
        POP   R6
        POP   R3
        POP   R2
        RET

; ------------------------------------------------------------ exceptions

CRASH8: LOADI R1, 8
        JMP   CRASH
CRASH9: LOADI R1, 9
        JMP   CRASH
CRASH10: LOADI R1, 10
        JMP   CRASH
CRASH11: LOADI R1, 11
        JMP   CRASH
CRASH12: LOAD R1, [EMPTIED]
        CMP   R1, 0
        JZ    CRASH0
        PUSH  R1                        ; the kernel did it on purpose: go where it wants
        LOADI R1, 0
        STORE R1, [EMPTIED]
        POP   R1
        STORE R1, [NUMBER]
        POP   R1                        ; address and flags pushed by the exception
        POP   R1
        LOAD  R1, [NUMBER]
        PUSH  R1
        RET
CRASH0: LOADI R1, 12

; The program did something impossible. It is ended, and a note is left for the desktop and the terminal.
CRASH:  LOADI R2, 0
        STORE R2, [PANEL_LISTEN]
        STORE R2, [IRQ_ENABLE]
        STORE R2, [IRQ_DONE]
        STORE R1, [NOTE_WHAT]
        LOAD  R2, [SP+0]
        STORE R2, [NOTE_WHERE]
        LOAD  R1, [CURRENT]
        CMP   R1, 0xFFFF
        JZ    POSTBAD                   ; the kernel itself
        LOADI R2, CRASH2                ; the program's stack is not needed. After an overflow it has no room left
        STORE R2, [EMPTIED]             ; for a CALL, and the next trap would stop the whole computer
CRASH1: POP   R2
        JMP   CRASH1
CRASH2: LOAD  R1, [CURRENT]
        CALL  PROC
        LOAD  R2, [R6+P_FILE]
        STORE R2, [NOTE_FILE]
        LOAD  R2, [NOTES]
        INC   R2
        STORE R2, [NOTES]
        LOADI R1, 0xFFFF
        JMP   FINISH

; ------------------------------------------------------------ requests of the front panel

; REQUESTS: carry them all out. Leaves the process to go on with in NEXT, and 0xFFFF in CURRENT if it was closed.
REQUESTS: LOAD R1, [PANEL_STATUS]
        CMP   R1, 0
        JNZ   REQ1
        RET
REQ1:   LOAD  R1, [PANEL_DATA]
        SHR   R2, R1, 12                ; what
        AND   R1, R1, 0x0FFF            ; with which file or process
        CMP   R2, 1
        JZ    REQ_OPEN
        CMP   R2, 2
        JZ    REQ_FOCUS
        CMP   R2, 3
        JZ    REQ_CLOSE
        CMP   R2, 4
        JNZ   REQUESTS
        LOADI R1, 0xFFFF                ; 4: everything pauses
        STORE R1, [NEXT]
        JMP   REQUESTS

REQ_OPEN: CALL OPENANY
        JMP   REQUESTS

REQ_FOCUS: AND R1, R1, 7
REQ2:   CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 0
        JZ    REQUESTS
        CMP   R2, 3
        JNZ   REQ5
        INC   R1                        ; it waits for a child: that one is meant
        LOADI R3, 0
REQ3:   PUSH  R1
        MOV   R1, R3
        CALL  PROC
        POP   R1
        LOAD  R2, [R6+P_PARENT]
        CMP   R2, R1
        JNZ   REQ4
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 0
        JZ    REQ4
        MOV   R1, R3
        JMP   REQ2
REQ4:   INC   R3
        CMP   R3, 8
        JNZ   REQ3
        JMP   REQUESTS
REQ5:   STORE R1, [NEXT]
        JMP   REQUESTS

REQ_CLOSE: AND R1, R1, 7
        CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 0
        JZ    REQUESTS
        LOAD  R2, [R6+P_FLAGS]
        AND   R2, R2, 2
        JZ    REQ6
        LOAD  R2, [R6+P_CLOSING]
        CMP   R2, 0
        JNZ   REQ6                      ; asked twice: it is closed at once
        INC   R2
        STORE R2, [R6+P_CLOSING]
        STORE R1, [NEXT]
        JMP   REQUESTS
REQ6:   LOAD  R4, [R6+P_SURFACE]        ; everybody in this window
        LOADI R1, 0
REQ7:   CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 0
        JZ    REQ9
        LOAD  R2, [R6+P_SURFACE]
        CMP   R2, R4
        JNZ   REQ9
        CALL  REMOVE
        LOAD  R2, [CURRENT]
        CMP   R2, R1
        JNZ   REQ8
        LOADI R2, 0xFFFF
        STORE R2, [CURRENT]
REQ8:   LOAD  R2, [NEXT]
        CMP   R2, R1
        JNZ   REQ9
        PUSH  R1
        CALL  ANYONE
        POP   R1
REQ9:   INC   R1
        CMP   R1, 8
        JNZ   REQ7
        JMP   REQUESTS

; OPENANY: start file R1 if it is a program, else the program for its type with it. R0 = process or 0xFFFF.
OPENANY: LOADI R2, 0
        CALL  SEEKE
        LOAD  R3, [DISK_DATA]
        CMP   R3, 2
        JNZ   OPN1
        LOAD  R2, [NEXT]
        PUSH  R2
        LOADI R2, 0
        CALL  SPAWN
        POP   R2
        CMP   R0, 0xFFFF
        JZ    OPN0
        LOAD  R3, [R6+P_FLAGS]
        AND   R3, R3, 1
        JZ    OPN0
        LOADI R3, 0                     ; it has no window of its own: the terminal will run it
        STORE R3, [R6+P_STATE]
        STORE R2, [NEXT]
        LOAD  R1, [R6+P_FILE]
        LOADI R2, SHELL
        JMP   OPN3
OPN0:   RET
OPN1:   LOADI R2, OPENERS
OPN2:   LOAD  R4, [R2]
        CMP   R4, 0
        JZ    OPN9
        CMP   R4, R3
        JZ    OPN3
        ADD   R2, R2, 4
        JMP   OPN2
OPN3:   PUSH  R2
        LOADI R2, PATHBUF
        CALL  K_PATH
        POP   R2
        LOAD  R1, [R2+2]
        CALL  RESOLVE
        CMP   R0, 0xFFFF
        JZ    OPN9
        MOV   R1, R0
        LOADI R2, PATHBUF
        JMP   SPAWN
OPN9:   LOADI R0, 0xFFFF
        RET

; SPAWN: prepare a process for program file R1 with the argument at R2 (or 0). It becomes NEXT.
; R0 = its number, or 0xFFFF if it is no good program or 8 are there already.
SPAWN:  STORE R2, [ARGFROM]
        STORE R1, [NUMBER]
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R3, [DISK_DATA]
        CMP   R3, 2
        JNZ   SPN9
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOAD  R4, [DISK_DATA]
        LOAD  R5, [DISK_DATA]           ; length of the file
        CMP   R4, 0
        JZ    SPN9
        ADD   R4, R4, FS
        STORE R4, [DISK_BLOCK]
        LOAD  R3, [DISK_DATA]           ; header: magic, version
        CMP   R3, 0x5631
        JNZ   SPN9
        LOAD  R3, [DISK_DATA]
        CMP   R3, 1
        JNZ   SPN9
        LOAD  R2, [DISK_DATA]           ; words in the file, code words, words of memory, flags
        LOAD  R3, [DISK_DATA]
        LOAD  R4, [DISK_DATA]
        LOAD  R7, [DISK_DATA]
        ADD   R1, R2, 16
        CMP   R1, R5
        JNZ   SPN9
        CMP   R4, 21985                 ; 0x4000 to 0xEBBF
        JNC   SPN9
        CMP   R4, R2
        JC    SPN9
        CMP   R2, R3
        JC    SPN9
        CMP   R3, 0
        JZ    SPN9
        AND   R1, R7, 4                 ; the extra memory belongs to one process at a time: no second one
        JZ    SPN0
        LOADI R1, 0
SPN6:   CALL  PROC
        LOAD  R5, [R6+P_STATE]
        CMP   R5, 0
        JZ    SPN7
        LOAD  R5, [R6+P_FLAGS]
        AND   R5, R5, 4
        JNZ   SPN9
SPN7:   INC   R1
        CMP   R1, 8
        JNZ   SPN6
SPN0:   LOADI R1, 0                     ; a free process
SPN1:   CALL  PROC
        LOAD  R5, [R6+P_STATE]
        CMP   R5, 0
        JZ    SPN2
        INC   R1
        CMP   R1, 8
        JNZ   SPN1
SPN9:   LOADI R0, 0xFFFF
        RET
SPN2:   STORE R2, [R6+P_TOTAL]
        STORE R4, [R6+P_SIZE]
        SHL   R3, 1
        ADD   R3, R3, APP
        STORE R3, [R6+P_CODE]
        STORE R7, [R6+P_FLAGS]
        STORE R1, [R6+P_SURFACE]
        LOAD  R2, [NUMBER]
        STORE R2, [R6+P_FILE]
        LOADI R2, 0
        STORE R2, [R6+P_PARENT]
        STORE R2, [R6+P_FOLDER]
        STORE R2, [R6+P_CLOSING]
        LOADI R2, 4
        STORE R2, [R6+P_STATE]
        STORE R1, [NEXT]
        MOV   R0, R1
        MUL   R2, R1, 80                ; its argument
        ADD   R2, R2, ARGS
        LOAD  R3, [ARGFROM]
        LOADI R4, 39
        CMP   R3, 0
        JZ    SPN4
SPN3:   LOAD  R5, [R3]
        STORE R5, [R2]
        CMP   R5, 0
        JZ    SPN5
        ADD   R2, R2, 2
        ADD   R3, R3, 2
        DEC   R4
        JNZ   SPN3
SPN4:   LOADI R5, 0
        STORE R5, [R2]
SPN5:   RET

; ------------------------------------------------------------ helpers

; PROC: R6 = address of process R1. R1 stays.
PROC:   SHL   R6, R1, 5
        ADD   R6, R6, PROCS
        RET

; SWAPSEEK: to the start of process R1 in the swap area.
SWAPSEEK: PUSH R2
        LOADI R2, 0
        CALL  SWAPPART
        POP   R2
        RET
; SWAPPART: to block R2 of the area of process CURRENT.
SWAPPART: PUSH R1
        LOAD  R1, [CURRENT]
        MUL   R1, R1, SWAP_EACH
        ADD   R1, R1, SWAP
        ADD   R1, R1, R2
        STORE R1, [DISK_BLOCK]
        POP   R1
        RET

; TODISK, FROMDISK: R3 words of memory at R2, at the present position of the disk.
TODISK: LOAD  R1, [R2]
        STORE R1, [DISK_DATA]
        ADD   R2, R2, 2
        DEC   R3
        JNZ   TODISK
        RET
FROMDISK: LOAD R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        DEC   R3
        JNZ   FROMDISK
        RET

; QUIET: silence, no alarm, no interrupts, no waiting keys or clicks. Uses R1.
QUIET:  LOADI R1, 0
        STORE R1, [IRQ_ENABLE]
        STORE R1, [IRQ_DONE]
        STORE R1, [TIMER_PERIOD]
        STORE R1, [LENGTH]
        STORE R1, [0x001A]              ; vector 13 belonged to the program
QUIET1: LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JNZ   QUIET1
QUIET2: LOAD  R1, [MOUSE_EVENT]
        CMP   R1, 0
        JNZ   QUIET2
        RET

; YIELD: a place inside a service where the program may be suspended.
YIELD:  PUSH  R1
        LOADI R1, 0
        STORE R1, [BUSY]
        LOADI R1, 1
        STORE R1, [SAFE]
        INT   14
        LOADI R1, 1
        STORE R1, [BUSY]
        POP   R1
        RET

; ============================================================ services

; INT 15: R0 = number of the service, R1 to R3 = what it needs. R0 = result, the others stay.
SYS:    CMP   R0, 31
        JNC   SYSBAD
        PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        PUSH  R5
        PUSH  R6
        PUSH  R7
        LOADI R7, 1
        STORE R7, [BUSY]
        LOADI R7, SYSRET
        PUSH  R7
        SHL   R0, 1
        LOAD  R7, [R0+SYSTABLE]
        PUSH  R7                        ; a jump to an address held in a table
        RET
SYSBAD: LOADI R0, 0xFFFF
        JMP   LEAVE
SYSRET: LOADI R7, 0
        STORE R7, [BUSY]
        POP   R7
        POP   R6
        POP   R5
        POP   R4
        POP   R3
        POP   R2
        POP   R1
LEAVE:  PUSH  R1
        LOAD  R1, [LATER]
LEAVE0: CMP   R1, 0
        JZ    LEAVE1
        JMP   SWITCH                    ; it looks as if the program had been interrupted here
LEAVE1: POP   R1
LEAVE2: IRET

; The services of the monitor, for programs written for it
S_PUTC: CALL  PUTC
        JMP   LEAVE
S_PUTS: CALL  PUTS
        JMP   LEAVE
S_PUTN: CALL  PUTN
        JMP   LEAVE
S_CLS:  CALL  K_CLS
        JMP   LEAVE
S_KEY:  LOADI R0, 8
        JMP   SYS
S_LINE: CALL  GETLINE
        JMP   LEAVE

S_READ: PUSH  R1                        ; R1 name, R2 address, R3 words
        PUSH  R2
        PUSH  R3
        PUSH  R2
        LOADI R2, 0
        LOADI R0, 11
        INT   15
        POP   R2
        CMP   R0, 0xFFFF
        JZ    SRD9
        MOV   R1, R0
        LOADI R0, 12
        INT   15
        PUSH  R0
        LOADI R0, 14
        INT   15
        POP   R0
SRD9:   POP   R3
        POP   R2
        POP   R1
        JMP   LEAVE
S_WRITE: PUSH R1
        PUSH  R2
        PUSH  R3
        PUSH  R2
        LOADI R2, 1
        LOADI R0, 11
        INT   15
        POP   R2
        CMP   R0, 0xFFFF
        JZ    SRD9
        MOV   R1, R0
        LOADI R0, 13
        INT   15
        SUB   R3, R3, R0                ; 0 if everything fitted
        LOADI R0, 14
        INT   15
        LOADI R0, 0
        CMP   R3, 0
        JZ    SRD9
        LOADI R0, 0xFFFF
        JMP   SRD9

K_EXIT: JMP   FINISH                    ; the stack is thrown away there

K_INK:  STORE R1, [INK]
        RET
K_GOTO: STORE R1, [TX]
        STORE R2, [TY]
        RET
K_WHERE: LOAD R0, [TY]
        SHL   R0, 8
        LOAD  R1, [TX]
        OR    R0, R0, R1
        RET

; Keyboard. A program that wants to know is sent key 28 when its window is closed.
K_KEY:  LOAD  R1, [CURRENT]
        CALL  PROC
        LOAD  R0, [R6+P_CLOSING]
        CMP   R0, 0
        JZ    KEY1
        LOADI R0, 0
        STORE R0, [R6+P_CLOSING]
        LOADI R0, 28
        RET
KEY1:   LOAD  R0, [KEY_DATA]
        RET
K_WAIT: CALL  K_KEY
        CMP   R0, 0
        JNZ   WAIT9
        LOAD  R1, [LATER]
        CMP   R1, 0
        JZ    K_WAIT
        CALL  YIELD
        JMP   K_WAIT
WAIT9:  RET

K_FRAME: LOAD R0, [FRAMES]
        LOAD  R1, [LASTFRAME]
        CMP   R0, R1
        JNZ   FRM1
        LOAD  R1, [LATER]
        CMP   R1, 0
        JZ    K_FRAME
        CALL  YIELD
        JMP   K_FRAME
FRM1:   STORE R0, [LASTFRAME]
        RET

; GETLINE: read a line into R1, at most R2 characters. R0 = length.
GETLINE: PUSH R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        MOV   R3, R1
        MOV   R4, R1
        SHL   R2, 1
        ADD   R2, R2, R4
LINE1:  PUSH  R1
        PUSH  R6
        CALL  K_WAIT
        POP   R6
        POP   R1
        CMP   R0, 10
        JZ    LINE5
        CMP   R0, 8
        JZ    LINE3
        CMP   R0, ' '
        JC    LINE1
        CMP   R0, 127
        JNC   LINE1
        CMP   R3, R2
        JZ    LINE1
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

; ------------------------------------------------------------ text: 42 columns, 24 lines

; PUTC: 10 starts a new line, 8 goes back and erases, 13 goes to the start of the line.
PUTC:   PUSH  R1
        PUSH  R2
        PUSH  R3
        LOAD  R2, [TX]
        CMP   R1, 10
        JZ    PUTC5
        CMP   R1, 8
        JZ    PUTC2
        CMP   R1, 13
        JZ    PUTC4
        CMP   R2, 42
        JC    PUTC1
        PUSH  R1
        LOADI R1, 10                    ; the line is full
        CALL  PUTC
        POP   R1
        LOADI R2, 0
PUTC1:  CALL  CELL
        STORE R1, [GCHAR]
        INC   R2
        JMP   PUTC9
PUTC2:  CMP   R2, 0
        JNZ   PUTC3
        LOAD  R3, [TY]                  ; back to the end of the line above
        CMP   R3, 0
        JZ    PUTC9
        DEC   R3
        STORE R3, [TY]
        LOADI R2, 42
PUTC3:  DEC   R2
        CALL  CELL
        LOADI R1, ' '
        STORE R1, [GCHAR]
        JMP   PUTC9
PUTC4:  LOADI R2, 0
        JMP   PUTC9
PUTC5:  LOADI R2, 0
        LOAD  R3, [TY]
        INC   R3
        CMP   R3, 24
        JC    PUTC6
        CALL  SCROLL
        LOADI R3, 23
PUTC6:  STORE R3, [TY]
PUTC9:  STORE R2, [TX]
        POP   R3
        POP   R2
        POP   R1
        RET

; CELL: point the graphics controller to column R2 of line TY. Uses R3.
CELL:   MUL   R3, R2, 6
        ADD   R3, R3, 2
        STORE R3, [BX]
        LOAD  R3, [TY]
        SHL   R3, 3
        STORE R3, [BY]
        LOAD  R3, [INK]
        STORE R3, [BCOLOUR]
        LOADI R3, 1
        STORE R3, [GSIZE]
        RET

; SCROLL: one line up. In a terminal (DRAW_ROW 192) the 192 rows above keep what has left the screen.
SCROLL: PUSH  R1
        PUSH  R2
        LOADI R1, 0
        STORE R1, [BX]
        STORE R1, [BY]
        STORE R1, [BSX]
        LOADI R1, 256
        STORE R1, [BW]
        LOAD  R2, [DRAW_ROW]
        CMP   R2, 192
        JNZ   SCR1
        LOADI R1, 0
        STORE R1, [DRAW_ROW]
        LOADI R1, 8
        STORE R1, [BSY]
        LOADI R1, 192
        STORE R1, [BH]
        LOADI R1, 2
        STORE R1, [BCOMMAND]
        STORE R2, [DRAW_ROW]
SCR1:   ADD   R1, R2, 8
        STORE R1, [BSY]
        LOADI R1, 184
        STORE R1, [BH]
        LOADI R1, 2
        STORE R1, [BCOMMAND]
        LOADI R1, 184
        STORE R1, [BY]
        LOADI R1, 8
        STORE R1, [BH]
        LOAD  R1, [INK]
        SHR   R1, 4
        STORE R1, [BCOLOUR]
        LOADI R1, 1
        STORE R1, [BCOMMAND]
        POP   R2
        POP   R1
        RET

K_CLS:  PUSH  R1
        LOADI R1, 0
        STORE R1, [TX]
        STORE R1, [TY]
        STORE R1, [BX]
        STORE R1, [BY]
        LOADI R1, 256
        STORE R1, [BW]
        LOADI R1, 192
        STORE R1, [BH]
        LOAD  R1, [INK]
        SHR   R1, 4
        STORE R1, [BCOLOUR]
        LOADI R1, 1
        STORE R1, [BCOMMAND]
        POP   R1
        RET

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

PUTN:   PUSH  R1
        PUSH  R2
        PUSH  R3
        LOADI R3, 0
PUTN1:  MOD   R2, R1, 10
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

; ============================================================ files

; SEEKE: the disk to word R2 of file entry R1.
SEEKE:  PUSH  R3
        SHR   R3, R1, 3
        ADD   R3, R3, FS_DIR
        STORE R3, [DISK_BLOCK]
        AND   R3, R1, 7
        SHL   R3, 5
        ADD   R3, R3, R2
        STORE R3, [DISK_WORD]
        POP   R3
        RET

; FATGET: R0 = block after block R1 of a file, 0xFFFF after the last, 0 if it is free.
FATGET: CALL  FATSEEK
        LOAD  R0, [DISK_DATA]
        RET
FATSEEK: PUSH R2
        SHR   R2, R1, 8
        ADD   R2, R2, FS_FAT
        STORE R2, [DISK_BLOCK]
        STORE R1, [DISK_WORD]           ; only its low eight bits count
        POP   R2
        RET

; ALLOC: take a free block and mark it as the last of its file. R0 = block, or 0 if the disk is full.
ALLOC:  PUSH  R1
        PUSH  R2
        LOAD  R1, [HINT]
        LOADI R2, FS_BLOCKS
ALC1:   INC   R1
        CMP   R1, FS_BLOCKS
        JC    ALC2
        LOADI R1, FS_DATA
ALC2:   CALL  FATGET
        CMP   R0, 0
        JZ    ALC3
        DEC   R2
        JNZ   ALC1
        LOADI R0, 0
        JMP   ALC4
ALC3:   CALL  FATSEEK
        LOADI R0, 0xFFFF
        STORE R0, [DISK_DATA]
        STORE R1, [HINT]
        MOV   R0, R1
ALC4:   POP   R2
        POP   R1
        RET

; RELEASE: all blocks of file entry R1 become free.
RELEASE: PUSH R1
        PUSH  R2
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
REL1:   CMP   R2, FS_DATA
        JC    REL2                      ; none, or not a data block: the disk is damaged
        CMP   R2, FS_BLOCKS
        JNC   REL2
        MOV   R1, R2
        CALL  FATGET
        MOV   R2, R0
        CALL  FATSEEK
        LOADI R0, 0
        STORE R0, [DISK_DATA]
        JMP   REL1
REL2:   POP   R2
        POP   R1
        RET

FREEBLK: PUSH R1
        PUSH  R2
        LOADI R1, FS_FAT
        STORE R1, [DISK_BLOCK]
        LOADI R2, FS_BLOCKS
        LOADI R0, 0
FRE1:   LOAD  R1, [DISK_DATA]
        CMP   R1, 0
        JNZ   FRE2
        INC   R0
FRE2:   DEC   R2
        JNZ   FRE1
        POP   R2
        POP   R1
        RET

; LOOKUP: R0 = entry called NAME in folder R4, or 0xFFFF.
LOOKUP: PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R5
        LOADI R1, 1
LOOK1:  LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 0
        JZ    LOOK3
        LOAD  R2, [DISK_DATA]
        CMP   R2, R4
        JNZ   LOOK3
        LOADI R3, NAME
LOOK2:  LOAD  R2, [DISK_DATA]
        LOAD  R5, [R3]
        CMP   R2, R5
        JNZ   LOOK3
        ADD   R3, R3, 2
        CMP   R3, NAME+24
        JNZ   LOOK2
        MOV   R0, R1
        JMP   LOOK4
LOOK3:  INC   R1
        CMP   R1, ENTRIES
        JNZ   LOOK1
        LOADI R0, 0xFFFF
LOOK4:  POP   R5
        POP   R3
        POP   R2
        POP   R1
        RET

; RESOLVE: follow the path at R1. R0 = its entry, or 0xFFFF. NAME = its last part, in capitals, and
; WITHIN = the folder that part is in, or 0xFFFF if there is none.
RESOLVE: PUSH R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        PUSH  R6
        MOV   R3, R1
        LOAD  R1, [CURRENT]             ; start in the folder of the program
        LOADI R4, 0
        CMP   R1, 0xFFFF
        JZ    RES0
        CALL  PROC
        LOAD  R4, [R6+P_FOLDER]
RES0:   LOADI R2, 0
        STORE R2, [WITHIN]
        LOAD  R2, [R3]
        CMP   R2, '/'
        JNZ   RES1
        LOADI R4, 0
RES1:   LOAD  R2, [R3]                  ; skip slashes
        CMP   R2, '/'
        JNZ   RES2
        ADD   R3, R3, 2
        JMP   RES1
RES2:   MOV   R0, R4
        CMP   R2, ' '+1
        JC    RES9                      ; the end: it was a folder
        LOADI R1, NAME
        LOADI R2, 0
RES3:   STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, NAME+24
        JNZ   RES3
        LOADI R1, NAME
RES4:   LOAD  R2, [R3]
        CMP   R2, '/'
        JZ    RES6
        CMP   R2, ' '+1
        JC    RES6
        ADD   R3, R3, 2
        CMP   R1, NAME+24
        JNC   RES4                      ; longer than a name: the rest does not count
        CMP   R2, 'a'
        JC    RES5
        CMP   R2, 'z'+1
        JNC   RES5
        SUB   R2, R2, 32
RES5:   STORE R2, [R1]
        ADD   R1, R1, 2
        JMP   RES4
RES6:   LOAD  R2, [NAME]
        CMP   R2, '.'
        JNZ   RES7
        LOAD  R2, [NAME+2]
        CMP   R2, 0
        JZ    RES1                      ; "." is the same folder
        CMP   R2, '.'
        JNZ   RES7
        LOAD  R2, [NAME+4]
        CMP   R2, 0
        JNZ   RES7
        MOV   R1, R4                    ; ".." is the one around it
        LOADI R2, 1
        CALL  SEEKE
        LOAD  R4, [DISK_DATA]
        JMP   RES1
RES7:   STORE R4, [WITHIN]
        CALL  LOOKUP
        LOAD  R2, [R3]
        CMP   R2, '/'
        JNZ   RES9
        CMP   R0, 0xFFFF
        JZ    RES8
        MOV   R1, R0                    ; more follows, so this must be a folder
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        MOV   R4, R0
        CMP   R2, 1
        JZ    RES1
RES8:   LOADI R0, 0xFFFF
        STORE R0, [WITHIN]
RES9:   POP   R6
        POP   R4
        POP   R3
        POP   R2
        POP   R1
        RET

; CREATE: a new entry NAME of type R3 in folder WITHIN. R0 = entry, or 0xFFFF.
CREATE: PUSH  R1
        PUSH  R2
        PUSH  R4
        LOAD  R4, [WITHIN]
        CMP   R4, 0xFFFF
        JZ    CRE8
        LOAD  R2, [NAME]
        CMP   R2, 0
        JZ    CRE8
        LOADI R1, 1
CRE1:   LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 0
        JZ    CRE2
        INC   R1
        CMP   R1, ENTRIES
        JNZ   CRE1
CRE8:   LOADI R0, 0xFFFF
        JMP   CRE9
CRE2:   LOADI R2, 0
        CALL  SEEKE
        STORE R3, [DISK_DATA]
        STORE R4, [DISK_DATA]
        LOADI R2, NAME
CRE3:   LOAD  R0, [R2]
        STORE R0, [DISK_DATA]
        ADD   R2, R2, 2
        CMP   R2, NAME+24
        JNZ   CRE3
        LOADI R0, 0
        LOADI R2, 18
CRE4:   STORE R0, [DISK_DATA]
        DEC   R2
        JNZ   CRE4
        CALL  STAMP
        MOV   R0, R1
CRE9:   POP   R4
        POP   R2
        POP   R1
        RET

; STAMP: entry R1 was changed now.
STAMP:  PUSH  R2
        LOADI R2, E_DAY
        CALL  SEEKE
        LOAD  R2, [DAY]
        STORE R2, [DISK_DATA]
        LOAD  R2, [HOURS]
        MUL   R2, R2, 60
        PUSH  R3
        LOAD  R3, [MINUTES]
        ADD   R2, R2, R3
        POP   R3
        STORE R2, [DISK_DATA]
        POP   R2
        RET

; TYPEOF: R3 = type for a file called NAME, from what follows the dot.
TYPEOF: PUSH  R1
        PUSH  R2
        PUSH  R4
        LOADI R1, NAME
TYP1:   LOAD  R2, [R1]
        CMP   R2, '.'
        JZ    TYP2
        ADD   R1, R1, 2
        CMP   R1, NAME+18
        JNZ   TYP1
        LOADI R3, 5
        JMP   TYP9
TYP2:   LOADI R4, KINDS
TYP3:   LOAD  R3, [R4+6]
        LOAD  R2, [R4]
        CMP   R2, 0
        JZ    TYP9                      ; none of them: data
        PUSH  R5
        LOAD  R5, [R1+2]
        CMP   R2, R5
        JNZ   TYP4
        LOAD  R2, [R4+2]
        LOAD  R5, [R1+4]
        CMP   R2, R5
        JNZ   TYP4
        LOAD  R2, [R4+4]
        LOAD  R5, [R1+6]
        CMP   R2, R5
TYP4:   POP   R5
        JZ    TYP9
        ADD   R4, R4, 8
        JMP   TYP3
TYP9:   POP   R4
        POP   R2
        POP   R1
        RET

; HANDLE: R6 = open file R1 of this program. Takes the caller back with R0 = 0xFFFF if it is not one.
HANDLE: CMP   R1, 8
        JNC   HND1
        SHL   R6, R1, 4
        ADD   R6, R6, FILES
        LOAD  R0, [R6+H_OWNER]
        LOAD  R4, [CURRENT]
        INC   R4
        CMP   R0, R4
        JNZ   HND1
        RET
HND1:   POP   R0                        ; skip the caller
        LOADI R0, 0xFFFF
        RET

; INUSE: R0 = 0 if nobody has file entry R1 open, 1 if it is being read, 2 if it is being written.
INUSE:  PUSH  R2
        PUSH  R3
        LOADI R0, 0
        LOADI R2, FILES
INU1:   LOAD  R3, [R2+H_OWNER]
        CMP   R3, 0
        JZ    INU2
        LOAD  R3, [R2+H_ENTRY]
        CMP   R3, R1
        JNZ   INU2
        LOAD  R0, [R2+H_MODE]
        INC   R0
INU2:   ADD   R2, R2, 16
        CMP   R2, FILES+128
        JNZ   INU1
        POP   R3
        POP   R2
        RET

; OPEN path R1, mode R2 (0 read, 1 write a new file or over an old one). R0 = number of the open file.
K_OPEN: LOADI R5, 0
OPE1:   SHL   R6, R5, 4
        ADD   R6, R6, FILES
        LOAD  R0, [R6+H_OWNER]
        CMP   R0, 0
        JZ    OPE2
        INC   R5
        CMP   R5, 8
        JNZ   OPE1
OPE9:   LOADI R0, 0xFFFF
        RET
OPE2:   STORE R2, [R6+H_MODE]
        CALL  RESOLVE
        CMP   R2, 0
        JNZ   OPE4
        CMP   R0, 0xFFFF                ; read
        JZ    OPE9
        MOV   R1, R0
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 1
        JZ    OPE9                      ; a folder
        CALL  INUSE
        CMP   R0, 2
        JZ    OPE9
        STORE R1, [R6+H_ENTRY]
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        STORE R2, [R6+H_BLOCK]
        LOAD  R2, [DISK_DATA]
        STORE R2, [R6+H_LEFT]
        JMP   OPE7
OPE4:   CMP   R0, 0xFFFF                ; write
        JNZ   OPE5
        CALL  TYPEOF
        CALL  CREATE
        CMP   R0, 0xFFFF
        JZ    OPE9
        MOV   R1, R0
        JMP   OPE6
OPE5:   MOV   R1, R0
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 1
        JZ    OPE9
        LOADI R2, E_FLAGS
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        AND   R2, R2, 1
        JNZ   OPE9                      ; protected
        CALL  INUSE
        CMP   R0, 0
        JNZ   OPE9
        CALL  RELEASE
        LOADI R2, E_FIRST
        CALL  SEEKE
        LOADI R2, 0
        STORE R2, [DISK_DATA]
        STORE R2, [DISK_DATA]
OPE6:   STORE R1, [R6+H_ENTRY]
        LOADI R2, 0
        STORE R2, [R6+H_BLOCK]
        STORE R2, [R6+H_LEFT]
OPE7:   LOADI R2, 0
        STORE R2, [R6+H_AT]
        LOAD  R2, [CURRENT]
        INC   R2
        STORE R2, [R6+H_OWNER]
        MOV   R0, R5
        RET

; READ file R1 to address R2, at most R3 words. R0 = words read.
K_READ: CALL  HANDLE
        LOAD  R0, [R6+H_LEFT]
        CMP   R0, R3
        JC    RD1
        MOV   R0, R3
RD1:    MOV   R3, R0
        LOAD  R4, [R6+H_LEFT]
        SUB   R4, R4, R0
        STORE R4, [R6+H_LEFT]
        PUSH  R0
RD2:    CMP   R3, 0
        JZ    RD9
        LOAD  R5, [R6+H_AT]
        LOAD  R1, [R6+H_BLOCK]
        CMP   R5, 256
        JNZ   RD3
        CALL  FATGET
        MOV   R1, R0
        STORE R1, [R6+H_BLOCK]
        LOADI R5, 0
RD3:    ADD   R1, R1, FS
        STORE R1, [DISK_BLOCK]
        STORE R5, [DISK_WORD]
        LOADI R4, 256                   ; R4: words from this block
        SUB   R4, R4, R5
        CMP   R4, R3
        JC    RD4
        MOV   R4, R3
RD4:    SUB   R3, R3, R4
        ADD   R5, R5, R4
        STORE R5, [R6+H_AT]
RD5:    LOAD  R1, [DISK_DATA]
        STORE R1, [R2]
        ADD   R2, R2, 2
        DEC   R4
        JNZ   RD5
        JMP   RD2
RD9:    POP   R0
        RET

; WRITE to file R1 from address R2, R3 words. R0 = words written, fewer if the disk is full.
K_WRITE: CALL HANDLE
        LOAD  R0, [R6+H_MODE]
        CMP   R0, 1
        JZ    WR0
        LOADI R0, 0xFFFF
        RET
WR0:    LOADI R0, 0
        PUSH  R0
WR1:    CMP   R3, 0
        JZ    WR9
        LOAD  R5, [R6+H_AT]
        LOAD  R1, [R6+H_BLOCK]
        CMP   R1, 0
        JZ    WR2
        CMP   R5, 256
        JNZ   WR4
WR2:    CALL  ALLOC
        CMP   R0, 0
        JZ    WR9
        CMP   R1, 0                     ; join it to the file
        JNZ   WR3
        LOAD  R1, [R6+H_ENTRY]
        PUSH  R2
        LOADI R2, E_FIRST
        CALL  SEEKE
        POP   R2
        STORE R0, [DISK_DATA]
        JMP   WR3A
WR3:    CALL  FATSEEK
        STORE R0, [DISK_DATA]
WR3A:   MOV   R1, R0
        STORE R1, [R6+H_BLOCK]
        LOADI R5, 0
WR4:    ADD   R1, R1, FS
        STORE R1, [DISK_BLOCK]
        STORE R5, [DISK_WORD]
        LOADI R4, 256
        SUB   R4, R4, R5
        CMP   R4, R3
        JC    WR5
        MOV   R4, R3
WR5:    SUB   R3, R3, R4
        ADD   R5, R5, R4
        STORE R5, [R6+H_AT]
        LOAD  R1, [R6+H_LEFT]
        ADD   R1, R1, R4
        STORE R1, [R6+H_LEFT]
        POP   R0
        ADD   R0, R0, R4
        PUSH  R0
WR6:    LOAD  R1, [R2]
        STORE R1, [DISK_DATA]
        ADD   R2, R2, 2
        DEC   R4
        JNZ   WR6
        JMP   WR1
WR9:    POP   R0
        RET

K_CLOSE: CALL HANDLE
        LOADI R0, 0
        STORE R0, [R6+H_OWNER]
        LOAD  R1, [R6+H_MODE]
        CMP   R1, 1
        JNZ   CLO1
        LOAD  R1, [R6+H_ENTRY]
        LOADI R2, E_LENGTH
        CALL  SEEKE
        LOAD  R2, [R6+H_LEFT]
        STORE R2, [DISK_DATA]
        CALL  STAMP
CLO1:   RET

; ENTRY number R1: its 32 words at R2. R0 = type, 0 if there is none.
K_ENTRY: CMP  R1, ENTRIES
        JNC   STA3
        MOV   R3, R2
        LOADI R2, 0
        CALL  SEEKE
        LOADI R4, 32
        LOAD  R0, [DISK_DATA]
        MOV   R2, R0
STA1:   STORE R2, [R3]
        ADD   R3, R3, 2
        DEC   R4
        JZ    STA4
        LOAD  R2, [DISK_DATA]
        JMP   STA1
STA4:   RET
STA3:   LOADI R0, 0
        RET
; STAT path R1: R0 = number of its entry or 0xFFFF, and the 32 words of the entry at R2 unless that is 0.
K_STAT: PUSH  R1
        CALL  RESOLVE
        MOV   R1, R0
        PUSH  R0
        CMP   R0, 0xFFFF
        JZ    ST21
        CMP   R2, 0
        JZ    ST21
        CALL  K_ENTRY
ST21:   POP   R0
        POP   R1
        RET

; DELETE path R1: a file, or an empty folder.
K_DELETE: CALL RESOLVE
        CMP   R0, 0xFFFF
        JZ    DEL9
        CMP   R0, 0
        JZ    DEL8
        MOV   R1, R0
        LOADI R2, E_FLAGS
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        AND   R2, R2, 1
        JNZ   DEL8
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 1
        JNZ   DEL3
        MOV   R4, R1
        LOADI R1, 1                     ; does anything live in this folder?
DEL1:   LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 0
        JZ    DEL2
        LOAD  R2, [DISK_DATA]
        CMP   R2, R4
        JZ    DEL8
DEL2:   INC   R1
        CMP   R1, ENTRIES
        JNZ   DEL1
        MOV   R1, R4
DEL3:   CALL  INUSE
        CMP   R0, 0
        JNZ   DEL8
        CALL  RELEASE
        LOADI R2, 0
        CALL  SEEKE
        STORE R2, [DISK_DATA]
        LOADI R0, 0
        RET
DEL8:   LOADI R0, 0xFFFF
DEL9:   RET

K_MKDIR: CALL RESOLVE
        CMP   R0, 0xFFFF
        JNZ   DEL8
        LOADI R3, 1
        JMP   CREATE

; RENAME path R1 to path R2: another name, another folder, or both.
K_RENAME: CALL RESOLVE
        CMP   R0, 0xFFFF
        JZ    DEL9
        CMP   R0, 0
        JZ    DEL8
        MOV   R5, R0
        MOV   R1, R0
        PUSH  R2
        LOADI R2, E_FLAGS
        CALL  SEEKE
        POP   R2
        LOAD  R3, [DISK_DATA]
        AND   R3, R3, 1
        JNZ   DEL8
        MOV   R1, R2
        CALL  RESOLVE
        CMP   R0, 0xFFFF
        JNZ   DEL8                      ; that name is taken
        LOAD  R4, [WITHIN]
        CMP   R4, 0xFFFF
        JZ    DEL8
REN1:   CMP   R4, R5                    ; a folder cannot go into itself
        JZ    DEL8
        CMP   R4, 0
        JZ    REN2
        MOV   R1, R4
        LOADI R2, 1
        CALL  SEEKE
        LOAD  R4, [DISK_DATA]
        JMP   REN1
REN2:   CALL  TYPEOF
        MOV   R1, R5
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R0, [DISK_DATA]
        CMP   R0, 1
        JZ    REN3
        CALL  SEEKE
        STORE R3, [DISK_DATA]
REN3:   LOAD  R4, [WITHIN]
        STORE R4, [DISK_DATA]
        LOADI R2, NAME
REN4:   LOAD  R0, [R2]
        STORE R0, [DISK_DATA]
        ADD   R2, R2, 2
        CMP   R2, NAME+24
        JNZ   REN4
        LOADI R0, 0
        RET

K_CHDIR: CALL RESOLVE
        CMP   R0, 0xFFFF
        JZ    DEL9
        MOV   R1, R0
        LOADI R2, 0
        CALL  SEEKE
        LOAD  R2, [DISK_DATA]
        CMP   R2, 1
        JNZ   DEL8
        MOV   R5, R0
        LOAD  R1, [CURRENT]
        CALL  PROC
        STORE R5, [R6+P_FOLDER]
        LOADI R0, 0
        RET
K_FOLDER: LOAD R1, [CURRENT]
        CALL  PROC
        LOAD  R0, [R6+P_FOLDER]
        RET

; PATH: write the full path of entry R1 at R2.
K_PATH: PUSH  R3
        PUSH  R4
        PUSH  R5
        MOV   R5, R2                    ; R5: where it goes
        CMP   R1, 0
        JNZ   PTH1
        LOADI R3, '/'
        STORE R3, [R5]
        ADD   R5, R5, 2
        JMP   PTH5
PTH1:   LOADI R4, 0                     ; the parts come out last first: keep them on the stack
PTH2:   CMP   R1, 0
        JZ    PTH3
        PUSH  R1
        INC   R4
        LOADI R2, 1
        CALL  SEEKE
        LOAD  R1, [DISK_DATA]
        CMP   R4, 8
        JNZ   PTH2
PTH3:   POP   R1
        LOADI R3, '/'
        STORE R3, [R5]
        ADD   R5, R5, 2
        LOADI R2, 2
        CALL  SEEKE
        LOADI R2, 12
PTH4:   LOAD  R3, [DISK_DATA]
        CMP   R3, 0
        JZ    PTH6
        STORE R3, [R5]
        ADD   R5, R5, 2
        DEC   R2
        JNZ   PTH4
PTH6:   DEC   R4
        JNZ   PTH3
PTH5:   LOADI R3, 0
        STORE R3, [R5]
        MOV   R0, R5
        POP   R5
        POP   R4
        POP   R3
        RET

; RUN: the program at path R1 with the argument at R2. R0 = its result if it writes into this window,
; else its process number; 0xFFFE if it cannot be started. Other files are opened with their program.
K_RUN:  CALL  RESOLVE
        CMP   R0, 0xFFFF
        JZ    RUN9
        MOV   R1, R0
        PUSH  R2
        LOADI R2, 0
        CALL  SEEKE
        POP   R2
        LOAD  R3, [DISK_DATA]
        CMP   R3, 2
        JZ    RUN1
        CALL  OPENANY
        JMP   RUN2
RUN1:   CALL  SPAWN
RUN2:   CMP   R0, 0xFFFF
        JZ    RUN9
        LOAD  R1, [CURRENT]
        CALL  PROC
        MOV   R5, R6                    ; R5: this process
        LOAD  R4, [R6+P_FOLDER]
        LOAD  R3, [R6+P_SURFACE]
        ADD   R2, R1, 1
        MOV   R1, R0
        CALL  PROC
        STORE R2, [R6+P_PARENT]
        STORE R4, [R6+P_FOLDER]
        LOAD  R2, [R6+P_FLAGS]
        AND   R2, R2, 1
        JZ    RUN3
        STORE R3, [R6+P_SURFACE]
        LOADI R2, 3
        STORE R2, [R5+P_STATE]
        PUSH  R5
        CALL  YIELD
        POP   R5
        LOAD  R0, [LASTX]
        STORE R0, [TX]
        LOAD  R0, [LASTY]
        STORE R0, [TY]
        LOAD  R0, [R5+P_RESULT]
        RET
RUN3:   PUSH  R0
        CALL  YIELD
        POP   R0
        RET
RUN9:   LOADI R0, 0xFFFE
        RET

K_ARG:  LOAD  R2, [CURRENT]             ; copy the argument to R1
        MUL   R2, R2, 80
        ADD   R2, R2, ARGS
        LOADI R0, 0
ARG1:   LOAD  R3, [R2]
        STORE R3, [R1]
        CMP   R3, 0
        JZ    ARG2
        ADD   R1, R1, 2
        ADD   R2, R2, 2
        INC   R0
        JMP   ARG1
ARG2:   RET

K_KILL: CMP   R1, 8                     ; end process R1, not oneself
        JNC   DEL8
        LOAD  R2, [CURRENT]
        CMP   R1, R2
        JZ    DEL8
        CALL  PROC
        LOAD  R2, [R6+P_STATE]
        CMP   R2, 2
        JNZ   DEL8
        CALL  REMOVE
        LOADI R0, 0
        RET

K_PROCS: LOADI R0, PROCS
        RET
K_TERM: LOADI R1, 192                   ; keep what scrolls off the screen
        STORE R1, [DRAW_ROW]
        STORE R1, [SHOW_ROW]
        LOADI R0, 0
        RET
K_NOTE: LOADI R0, NOTES
        RET
K_PROTECT: CALL RESOLVE                 ; path R1, R2 = 1 protected, 0 not
        CMP   R0, 0xFFFF
        JZ    DEL9
        MOV   R1, R0
        MOV   R3, R2
        LOADI R2, E_FLAGS
        CALL  SEEKE
        STORE R3, [DISK_DATA]
        LOADI R0, 0
        RET

; ============================================================ data

        .data
PROCS:  .space 128                      ; first, so that its address never changes: 0x3000
NOTES:  .word 0                         ; how many programs crashed, and the last one: exception, address, file
NOTE_WHAT: .word 0
NOTE_WHERE: .word 0
NOTE_FILE: .word 0
CURRENT: .word 0xFFFF                   ; the process that runs
NEXT:   .word 0xFFFF
SAFE:   .word 0
BUSY:   .word 0                         ; inside a service of INT 15
LATER:  .word 0
EMPTIED: .word 0
NUMBER: .word 0
ARGFROM: .word 0
LASTFRAME: .word 0
LASTX:  .word 0
LASTY:  .word 0
HINT:   .word FS_DATA
WITHIN: .word 0
TX:     .word 0
TY:     .word 0
INK:    .word 0x07
NAME:   .space 12
PATHBUF: .space 106
FILES:  .space 64
ARGS:   .space 320

; What belongs to a program besides its registers and memory
CONTEXT: .word DISK_WORD, DISK_BLOCK, TIMER_PERIOD, 0x001A, IRQ_ENABLE, VIDEO_MODE, CURSOR, KEY_ASK, VOLUME, WAVE
        .word SHOW_ROW, DRAW_ROW, GSIZE, BX, BY, BW, BH, BCOLOUR, BSX, BSY, TX, TY, INK, LINE_LOOP, SCENE_KIND, SCENE_AT
CONTEXT_END: .word 0

PALETTE: .word 0x0843, 0x10C9, 0x15EB, 0x15F1, 0x44C8, 0x3532, 0x4DA7, 0x5F19, 0x2D8E, 0x261B, 0x3310, 0x373C, 0x75AB, 0x6A18, 0x770B, 0x7BDE

SYSTABLE: .word K_EXIT, PUTC, PUTS, PUTN, K_CLS, K_INK, K_GOTO, K_KEY, K_WAIT, K_WHERE
        .word K_FRAME, K_OPEN, K_READ, K_WRITE, K_CLOSE, K_STAT, K_ENTRY, K_DELETE, K_MKDIR, K_RENAME
        .word K_CHDIR, K_FOLDER, K_PATH, K_RUN, K_ARG, K_KILL, FREEBLK, K_PROCS, K_TERM, K_NOTE
        .word K_PROTECT

; File types by the last part of the name: 2 program, 3 text, 4 picture, 5 other data, 6 table, 7 records, 8 song
KINDS:  .word 'A','P','P', 2, 'T','X','T', 3, 'P','I','C', 4, 'T','A','B', 6, 'R','E','C', 7, 'S','N','G', 8
        .word 0, 0, 0, 5
SHELL:  .word 0, T_SHELL
OPENERS: .word 3, T_NOTES, 4, T_PAINT, 6, T_SHEET, 7, T_CARDS, 8, T_MUSIC, 0
T_SHELL: .string "/SYSTEM/BIN/TERMINAL.APP"
T_NOTES: .string "/PROGRAMS/EDITORS/NOTES.APP"
T_PAINT: .string "/PROGRAMS/EDITORS/PAINT.APP"
T_SHEET: .string "/PROGRAMS/EDITORS/SHEET.APP"
T_CARDS: .string "/PROGRAMS/EDITORS/CARDS.APP"
T_MUSIC: .string "/PROGRAMS/EDITORS/MUSIC.APP"

T_MAGIC: .string "V16FS1"
T_TITLE: .string "V16/OS\n\n"
T_CPU:  .string "Processor    "
T_MEM:  .string "Memory       "
T_DEV:  .string "Devices      "
T_DISK: .string "Disk         "
T_FILES: .string "Files        "
T_FREE: .string ", "
T_KB:   .string " KB free\n"
T_OK:   .string "OK\n"
T_BAD:  .string "FAILED\n"
T_READY: .string "\nReady\n"
T_RECOVER: .string "no file system\n\nPress F to format it. This makes an empty\ndisk. To get the programs back, put in the\noriginal disk from the power menu.\n"
T_FOLDERS: .word '/','S','Y','S','T','E','M',0,0,0,0,0
        .word '/','P','R','O','G','R','A','M','S',0,0,0
        .word '/','D','O','C','U','M','E','N','T','S',0,0
        .word '/','D','R','A','W','I','N','G','S',0,0,0
        .word '/','D','A','T','A',0,0,0,0,0,0,0
        .word '/','T','E','M','P',0,0,0,0,0,0,0
        .word 0
