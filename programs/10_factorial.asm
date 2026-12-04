;! title: Recursive factorial
;! about: 7! by recursion. Watch the stack grow on the way down and shrink on the way back.
;! expect: R0 = 5040, R1 = 7

        LOADI R1, 7
        CALL  FACT
        HALT

FACT:   CMP   R1, 1             ; FACT(n): argument R1, result R0
        JNZ   RECURSE
        LOADI R0, 1
        RET
RECURSE:
        PUSH  R1
        DEC   R1
        CALL  FACT
        POP   R1
        MUL   R0, R0, R1
        RET
