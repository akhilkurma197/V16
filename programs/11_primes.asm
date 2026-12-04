;! title: Sieve of Eratosthenes
;! about: Find the primes below 1000. A longer program for Turbo speed.
;! expect: R0 = 168, R7 = 997

        .equ  LIMIT, 1000

        LOADI R1, 2             ; candidate
NEXT:   SHL   R2, R1, 1
        LOAD  R3, [R2+SIEVE]
        CMP   R3, 0
        JNZ   SKIP              ; already crossed out
        INC   R0                ; a prime: count it, remember it
        MOV   R7, R1
        LOADI R4, 1
        MUL   R5, R1, 2         ; cross out its multiples
CROSS:  CMP   R5, LIMIT
        JNC   SKIP
        SHL   R6, R5, 1
        STORE R4, [R6+SIEVE]
        ADD   R5, R1
        JMP   CROSS
SKIP:   INC   R1
        CMP   R1, LIMIT
        JNZ   NEXT
        HALT

        .data
SIEVE:  .space LIMIT
