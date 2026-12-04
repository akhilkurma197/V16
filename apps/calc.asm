;! title: Calculator
;! about: Works out whole-number expressions with + - * / % and brackets, by recursive descent.
;! needs: monitor

; expression = term { (+ | -) term }
; term       = factor { (* | / | %) factor }
; factor     = number | - factor | ( expression )
;
; R7 points at the next character. Each routine leaves its value in R0.
; A value kept while another is worked out lives on the stack.

START:  INT   3
        LOADI R1, T_TITLE
        INT   1
NEXT:   LOADI R1, T_PROMPT
        INT   1
        LOADI R1, LINE
        LOADI R2, 28
        INT   5
        CMP   R0, 0
        JNZ   WORK
        RET                             ; an empty line ends the program
WORK:   LOADI R7, LINE
        LOADI R1, 0
        STORE R1, [ERROR]
        CALL  EXPR
        CALL  SKIP
        CMP   R1, 0
        JZ    WHOLE
        LOADI R1, T_WHAT                ; something is left over
        CALL  FAIL
WHOLE:  LOAD  R1, [ERROR]
        CMP   R1, 0
        JNZ   SAYIT
        LOADI R1, ' '
        INT   0
        INT   0
        CMP   R0, 0x8000                ; negative: print the sign, then the size
        JC    PLUS
        LOADI R1, '-'
        INT   0
        NEG   R0
PLUS:   MOV   R1, R0
        INT   2
        LOADI R1, 10
        INT   0
        JMP   NEXT
SAYIT:  INT   1
        JMP   NEXT

; FAIL: remember the first message, in R1.
FAIL:   PUSH  R2
        LOAD  R2, [ERROR]
        CMP   R2, 0
        JNZ   FAIL1
        STORE R1, [ERROR]
FAIL1:  POP   R2
        RET

; SKIP: R1 = next character that is not a space, without passing it.
SKIP:   LOAD  R1, [R7]
        CMP   R1, ' '
        JNZ   SKIP1
        ADD   R7, R7, 2
        JMP   SKIP
SKIP1:  RET

; ------------------------------------------------------------ expression

EXPR:   CALL  TERM
EXPR1:  CALL  SKIP
        CMP   R1, '+'
        JZ    SUM
        CMP   R1, '-'
        JZ    MINUS
        RET
SUM:    ADD   R7, R7, 2
        PUSH  R0
        CALL  TERM
        POP   R2
        ADD   R0, R2, R0
        JO    BIG1                      ; the V flag: the sum does not fit
        JMP   EXPR1
MINUS:  ADD   R7, R7, 2
        PUSH  R0
        CALL  TERM
        POP   R2
        SUB   R0, R2, R0
        JO    BIG1
        JMP   EXPR1
BIG1:   LOADI R1, T_BIG
        CALL  FAIL
        JMP   EXPR1

; ------------------------------------------------------------ term

TERM:   CALL  FACTOR
TERM1:  CALL  SKIP
        CMP   R1, '*'
        JZ    TIMES
        CMP   R1, '/'
        JZ    OVER
        CMP   R1, '%'
        JZ    OVER
        RET
TIMES:  ADD   R7, R7, 2
        PUSH  R0
        CALL  FACTOR
        POP   R2
        MUL   R0, R2, R0
        JO    BIG2
        JMP   TERM1
BIG2:   LOADI R1, T_BIG
        CALL  FAIL
        JMP   TERM1

; The processor divides unsigned numbers, so divide the sizes and set the sign afterwards.
OVER:   ADD   R7, R7, 2
        PUSH  R1                        ; / or %
        PUSH  R0
        CALL  FACTOR
        POP   R2
        POP   R3
        CMP   R0, 0
        JZ    ZERO
        LOADI R4, 0                     ; R4: is the quotient negative?
        LOADI R5, 0                     ; R5: is the remainder negative?
        CMP   R2, 0x8000
        JC    OVER1
        NEG   R2
        LOADI R4, 1
        LOADI R5, 1
OVER1:  CMP   R0, 0x8000
        JC    OVER2
        NEG   R0
        XOR   R4, R4, 1
OVER2:  CMP   R3, '%'
        JZ    REST
        DIV   R0, R2, R0
        CMP   R4, 0
        JZ    TERM1
        NEG   R0
        JMP   TERM1
REST:   MOD   R0, R2, R0
        CMP   R5, 0
        JZ    TERM1
        NEG   R0
        JMP   TERM1
ZERO:   LOADI R1, T_ZERO
        CALL  FAIL
        JMP   TERM1

; ------------------------------------------------------------ factor

FACTOR: CALL  SKIP
        CMP   R1, '-'
        JZ    NEGATE
        CMP   R1, '('
        JZ    BRACKET
        LOADI R0, 0
        CMP   R1, '0'
        JC    WHAT
        CMP   R1, '9'+1
        JNC   WHAT
DIGIT:  MUL   R0, R0, 10
        JO    BIG3
        SUB   R1, R1, '0'
        ADD   R0, R0, R1
        JO    BIG3
DIGIT1: ADD   R7, R7, 2
        LOAD  R1, [R7]
        CMP   R1, '0'
        JC    DIGIT2
        CMP   R1, '9'+1
        JC    DIGIT
DIGIT2: RET
BIG3:   LOADI R1, T_BIG
        CALL  FAIL
        JMP   DIGIT1
WHAT:   LOADI R1, T_WHAT
        JMP   FAIL
NEGATE: ADD   R7, R7, 2
        CALL  FACTOR
        NEG   R0
        RET
BRACKET: ADD  R7, R7, 2
        CALL  EXPR
        CALL  SKIP
        CMP   R1, ')'
        JNZ   WHAT
        ADD   R7, R7, 2
        RET

        .data
ERROR:  .word 0                         ; address of the first message, or 0
LINE:   .space 32
T_TITLE: .string "CALCULATOR\n+ - * / % AND BRACKETS\nAN EMPTY LINE ENDS IT\n\n"
T_PROMPT: .string "= "
T_WHAT: .string "  I DO NOT UNDERSTAND THAT\n"
T_BIG:  .string "  TOO LARGE FOR 16 BITS\n"
T_ZERO: .string "  DIVISION BY ZERO\n"
