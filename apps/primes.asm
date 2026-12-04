;! title: Primes
;! about: Prints every prime number below 300 by trial division, through the services of the monitor.
;! needs: monitor

START:  INT   3                         ; clear the screen
        LOADI R2, 2                     ; candidate
NEXT:   LOADI R3, 2                     ; divisor
TRY:    MUL   R4, R3, R3
        CMP   R2, R4
        JC    PRIME                     ; divisor squared is larger: nothing divides it
        MOD   R4, R2, R3
        JZ    SKIP
        INC   R3
        JMP   TRY
PRIME:  LOADI R1, ' '                   ; four characters for each number
        CMP   R2, 100
        JNC   WIDE
        INT   0
        CMP   R2, 10
        JNC   WIDE
        INT   0
WIDE:   INT   0
        MOV   R1, R2
        INT   2
SKIP:   INC   R2
        CMP   R2, 300
        JNZ   NEXT
        LOADI R1, 10
        INT   0
        RET
