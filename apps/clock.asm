;! title: Clock
;! about: Shows the time in large digits. The timer interrupts the processor; the main loop only waits for a key.

        .equ KEY_DATA,     0xF802
        .equ VIDEO_MODE,   0xF810
        .equ TIMER_PERIOD, 0xF822
        .equ TIMER_DONE,   0xF824
        .equ HOURS,        0xF826
        .equ MINUTES,      0xF828
        .equ SECONDS,      0xF82A
        .equ IRQ_ENABLE,   0xF860
        .equ IRQ_DONE,     0xF864
        .equ PICTURE,      0xF000
        .equ VECTOR_13,    0x001A
        .equ MONITOR_HERE, 0x0020

START:  LOADI R1, 0
        STORE R1, [VIDEO_MODE]
        LOADI R1, PICTURE
        LOADI R2, 0
CLEAR:  STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, PICTURE+2048
        JNZ   CLEAR
        CALL  SHOW

        LOADI R1, TICK                  ; our routine handles device interrupts
        STORE R1, [VECTOR_13]
        LOADI R1, 100
        STORE R1, [TIMER_PERIOD]        ; ten alarms a second
        LOADI R1, 2
        STORE R1, [IRQ_ENABLE]          ; from now on the timer may interrupt

WAIT:   LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JZ    WAIT

        LOADI R1, 0
        STORE R1, [IRQ_ENABLE]
        STORE R1, [TIMER_PERIOD]
        LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

; ------------------------------------------------------------ the interrupt

TICK:   PUSH  R1
        PUSH  R2
        PUSH  R3
        PUSH  R4
        PUSH  R5
        PUSH  R6
        PUSH  R7
        CALL  SHOW
        STORE R1, [TIMER_DONE]
        STORE R1, [IRQ_DONE]
        POP   R7
        POP   R6
        POP   R5
        POP   R4
        POP   R3
        POP   R2
        POP   R1
        IRET

; ------------------------------------------------------------ drawing

SHOW:   LOAD  R1, [HOURS]
        LOADI R7, PICTURE+514           ; row 8, column 1
        CALL  PAIR
        LOAD  R1, [MINUTES]
        LOADI R7, PICTURE+546           ; row 8, column 17
        CALL  PAIR

        LOAD  R1, [SECONDS]             ; the colon is lit in even seconds
        AND   R2, R1, 1
        XOR   R2, R2, 1
        MUL   R2, R2, 14
        STORE R2, [PICTURE+734]         ; row 11, column 15
        STORE R2, [PICTURE+990]         ; row 15, column 15

        SHR   R1, 1                     ; a line grows by one cell every two seconds
        LOADI R2, 0
LINE:   LOADI R3, 1
        CMP   R2, R1
        JNC   LINE1
        LOADI R3, 11
LINE1:  SHL   R4, R2, 1
        STORE R3, [R4+PICTURE+1538]     ; row 24, from column 1
        INC   R2
        CMP   R2, 30
        JNZ   LINE
        RET

; PAIR: R1 as two digits with the top left corner at R7.
PAIR:   PUSH  R1
        DIV   R1, R1, 10
        CALL  DIGIT
        POP   R1
        MOD   R1, R1, 10
        ADD   R7, R7, 14

; DIGIT: digit R1 at R7. Three by five dots, each two by two cells.
DIGIT:  SHL   R1, 1
        LOAD  R2, [R1+SHAPES]           ; fifteen dots, the first in bit 14
        MOV   R3, R7
        LOADI R4, 5                     ; rows
DIG1:   LOADI R5, 3                     ; columns
DIG2:   LOADI R6, 0
        AND   R1, R2, 0x4000
        JZ    DIG3
        LOADI R6, 14
DIG3:   STORE R6, [R3]
        STORE R6, [R3+2]
        STORE R6, [R3+64]
        STORE R6, [R3+66]
        ADD   R3, R3, 4
        SHL   R2, 1
        DEC   R5
        JNZ   DIG2
        ADD   R3, R3, 116               ; two rows down, three dots back
        DEC   R4
        JNZ   DIG1
        RET

        .data
SHAPES: .word 0b111101101101111         ; 0
        .word 0b010110010010111
        .word 0b111001111100111
        .word 0b111001111001111
        .word 0b101101111001001
        .word 0b111100111001111         ; 5
        .word 0b111100111101111
        .word 0b111001001001001
        .word 0b111101111101111
        .word 0b111101111001111
