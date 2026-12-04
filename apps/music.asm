;! title: Music
;! about: Plays the Ode to Joy on the sound device and draws each note as a bar. Any key ends it.

        .equ KEY_DATA,   0xF802
        .equ VIDEO_MODE, 0xF810
        .equ TONE,       0xF830
        .equ LENGTH,     0xF832
        .equ PLAYING,    0xF834
        .equ PICTURE,    0xF000
        .equ MONITOR_HERE, 0x0020

        .equ G3, 196                    ; notes in hertz
        .equ C4, 262
        .equ D4, 294
        .equ E4, 330
        .equ F4, 349
        .equ G4, 392

START:  LOADI R1, 0
        STORE R1, [VIDEO_MODE]
        CALL  WIPE
        LOADI R7, TUNE                  ; R7: the note
        LOADI R6, 0                     ; R6: its column, as a byte offset
NOTE:   LOAD  R1, [R7]
        CMP   R1, 0
        JZ    EXIT
        STORE R1, [TONE]
        LOAD  R2, [R7+2]
        STORE R2, [LENGTH]              ; the note starts here
        CALL  BAR
HOLD:   LOAD  R1, [KEY_DATA]
        CMP   R1, 0
        JNZ   EXIT
        LOAD  R1, [PLAYING]
        CMP   R1, 0
        JNZ   HOLD
        ADD   R7, R7, 4
        ADD   R6, R6, 2
        CMP   R6, 64
        JNZ   NOTE
        CALL  WIPE                      ; the picture is full
        LOADI R6, 0
        JMP   NOTE

EXIT:   LOADI R1, 0
        STORE R1, [LENGTH]
        LOAD  R1, [MONITOR_HERE]
        CMP   R1, 1
        JNZ   OFF
        RET
OFF:    HALT

; BAR: column R6, one cell high for every 14 hertz of the note in R1.
BAR:    DIV   R1, R1, 14
        ADD   R2, R6, PICTURE+1984      ; bottom row
        SHR   R3, R1, 2
        ADD   R3, R3, 7                 ; the colour follows the note
BAR1:   STORE R3, [R2]
        SUB   R2, R2, 64
        DEC   R1
        JNZ   BAR1
        RET

WIPE:   LOADI R1, PICTURE
        LOADI R2, 0
WIPE1:  STORE R2, [R1]
        ADD   R1, R1, 2
        CMP   R1, PICTURE+2048
        JNZ   WIPE1
        RET

        .data                           ; hertz, milliseconds
TUNE:   .word E4,300, E4,300, F4,300, G4,300, G4,300, F4,300, E4,300, D4,300
        .word C4,300, C4,300, D4,300, E4,300, E4,450, D4,150, D4,600
        .word E4,300, E4,300, F4,300, G4,300, G4,300, F4,300, E4,300, D4,300
        .word C4,300, C4,300, D4,300, E4,300, D4,450, C4,150, C4,600
        .word D4,300, D4,300, E4,300, C4,300, D4,300, E4,150, F4,150, E4,300, C4,300
        .word D4,300, E4,150, F4,150, E4,300, D4,300, C4,300, D4,300, G3,600
        .word E4,300, E4,300, F4,300, G4,300, G4,300, F4,300, E4,300, D4,300
        .word C4,300, C4,300, D4,300, E4,300, D4,450, C4,150, C4,600
        .word 0
