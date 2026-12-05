# Writing programs for V16/OS

A program is written in **V16 assembly** ([ISA.md](ISA.md)) or in **VC**, a small language that looks like C.
`v16/compiler.py` translates VC to V16 assembly, and the assembler makes machine code of that. Both run on the
laptop. Two V16 programs do the same on the V16 itself, see below. What the V16 executes is the machine code and nothing else. There is no interpreter.

The kernel and the terminal are written in assembly by hand. The other applications are written in VC. *V16 Studio* shows
the assembly of every program, with each line of VC as a comment above its instructions, and CPU Lab steps through it.

## From an idea to a window

1. Open *V16 Studio* on the desktop. It starts with a working program. *Open...* has empty ones for VC and
   assembly, and a copy of every program of the system.
2. *Problems* lists mistakes while you write, *Assembly* the result.
3. *Run* writes the program to `/PROGRAMS` on the V16 disk and its source to `/PROGRAMS/SOURCE`, then asks the
   kernel to start it. From then on it is a program like the others: in the start menu, in Files and in the terminal.
4. *Debug* does the same and stops at the first instruction in CPU Lab. Set breakpoints there, or step.
5. To remove it, delete it in Files, or type `DEL /PROGRAMS/NAME.APP` in the terminal.

Programs of the system are protected. A copy gets a name that begins with `MY`.

## Without the laptop

The V16 can translate its own programs. In the terminal:

```
EDIT /PROGRAMS/HELLO.VC         write it in Notes, Ctrl+S, close the window
CC /PROGRAMS/HELLO.VC           makes /PROGRAMS/HELLO.APP
HELLO
```

`CC` reads the text twice, writes assembly to `/TEMP/CC.ASM` and starts `ASM` on it. `ASM name.ASM` also works alone. Mistakes
are shown with their lines. A second name says where the program goes. The first program on this page takes about 9 seconds, games 14 to 46.

| | On the laptop | On the V16 |
|---|---|---|
| Assembly | All | No `.org` and `.vector`, which programs of V16/OS cannot use. The file is the same, word for word |
| Size of a program | 21,984 words (`0x4000`–`0xEBBF`) | 6,144 words of machine code and data, 760 names in assembly, 300 names in VC |
| Variables of a function | The four most used are in registers | All are in memory, so the code is 25 to 30 % longer |
| `a = b = 3` | Allowed | Write two statements |
| A variable without a value | Is reported | Is not noticed |
| Characters in texts | | Only those of the keyboard, 500 in a text |

Of the 33 VC programs that were there before it, `CC` translates 29. The others need more names than it has room for, and so does `CC` itself.
In Notes a text has a limit too, so longer programs are easier to write in Studio.

## The smallest programs

A window:

```c
//! title: Hello
//! about: Counts clicks and keys
//! icon: app

use ui;

void main() {
    int e, count;
    count = 0;
    fill(0, 0, 256, 192, NAVY);
    centred(80, "Click, or press a key", WHITE + CLEAR);
    while (1) {
        e = wait_event();
        if (e == KEY && ev_key == KEY_ESC) return;
        if (e == KEY || e == PRESS) {
            count++;
            number_at(116, 96, count, 4, YELLOW + 16 * NAVY);
        }
    }
}
```

A command for the terminal, `ADDUP 12 30`:

```c
//! title: Add up
//! flags: console

int line[41];

void main() {
    int s, sum;
    argument(line);
    s = line; sum = 0;
    while (*s) {
        sum += parse(s);
        s = digits_end;
        while (*s == ' ') s += 2;
    }
    putn(sum);
    putc('\n');
}
```

A game that moves smoothly:

```c
//! title: Ball
//! kind: Arcade

use game;

int x, y, dx, dy;

void main() {
    pages();                              // show one page, draw on the other
    x = 100; y = 50; dx = 2; dy = 1;
    while (key() != KEY_ESC) {
        fill(0, 0, 256, 192, BLACK);
        x += dx; y += dy;
        if (x < 0 || x > 248) { dx = -dx; tone(440, 20); }
        if (y < 0 || y > 184) { dy = -dy; tone(330, 20); }
        fill(x, y, 8, 8, CYAN);
        flip();
        frame();                          // wait for the next of 60 pictures a second
    }
}
```

These programs are translated and run by `tests/test_docs.py`.

## Lines at the top

`//! key: value`, or `;! key: value` in assembly.

| Key | Meaning |
|---|---|
| `title` | Name of the window, up to 16 characters |
| `about` | One sentence for the start menu |
| `folder` | Where a program of the system goes. Yours go to `/PROGRAMS` |
| `icon` | `app`, `console`, `game`, `text` and others in `ui/src/desktop/icons.tsx` |
| `flags` | `console`: writes into the terminal. `ask`: gets key 28 before it is closed |
| `keys`, `kind`, `status` | Shown in the library of games |

## The language

* There is one type, `int`: a word of 16 bits. `void` is a function without a result.
* **Signs.** `<` `<=` `>` `>=` compare with signs, −32768 to 32767. `below(a, b)` compares without. `/` `%` and `>>`
  work without signs, as the instructions `DIV`, `MOD` and `SHR` do. Divide the amount and put the sign back.
* Statements: `if` `else` `while` `for` `break` `continue` `return` and blocks.
* Operators as in C, also `? :`, `&&`, `||`, `++` and `op=`. `&&` and `||` stop as soon as the answer is known.
* `const NAME = 5;` is a number and needs no memory.
* Variables outside functions keep their values and begin at 0. Variables of a function
  have no value at first. Reading one before that is a mistake the translator reports.
* Arrays are declared outside functions: `int a[20];` `int b[] = {1, 2, 3};` `int s[] = "text";`. An array name is its address.
* `a[i]` counts words. `*p` is the word at address p. **Adding to an address counts bytes**: the next word is `p + 2`.
* A text is the address of its characters, one in each word, with 0 at the end.
* `*0xF820` reads a device register, `*0xF830 = 440` writes one.
* `sys(number, a, b, c)` calls a service of the kernel ([SYSTEM.md](SYSTEM.md), section 6).
* `use name;` reads a library from `system/lib`. `core` is always there. Only functions that are used become code.

What C has and VC does not: other types, structures, pointers with types, `do`, `switch`, `goto`, the preprocessor,
arrays inside functions, and functions that call themselves. Variables have fixed addresses, so a second call would
overwrite the first. The translator finds such a circle and names it. Work that needs recursion uses an array as
its own stack, as *Maze* and *Mines* do.

Some messages and what helps:

| Message | Do this |
|---|---|
| This expression is too deep | There are four registers for it. Put a part into a variable |
| Only the first four values of a call may contain another call | Work the fifth out before |
| Work out the value before this statement | `a[i] += f()` becomes `v = f(); a[i] += v;` |
| ... has no value yet | Variables of a function do not begin at 0. Give it one first |
| ... exists already | The name belongs to a library, for example `page`, `line`, `over` or `number` |
| The program needs more than the 21,984 words between 4000 and EBBF | Arrays count too, two bytes for each word |

## How it becomes machine code

Expressions are worked out in R0 to R3. Up to four values are handed over in R0 to R3, the others in memory. The
result comes back in R0. The four variables a function uses most live in R4 to R7, which the function saves
first. All others have a fixed word. In assembly a function is called `F_name` and a variable `G_name` or `V_function_name`.

VC code is about two to three times as long as careful assembly. The inner loops of the kernel and the terminal are assembly for that
reason, and drawing is left to the blitter.

A function can be written in assembly inside a VC program. Its body is only `asm` and strings of instructions.
A `;` inside a string separates two instructions, and a label ends with `:`. The values arrive in R0 to R3, and the
result is left in R0. Only R0 to R3 may be changed. Global variables are reached as `G_name`. The function must end with `RET`.

```
int amount(int a) { asm "CMP R0, 0; JN AMOUNT; RET" "AMOUNT: NEG R0" "RET"; }
```

Labels belong to the whole program, so give them names of their own. V16 Racing uses this for its multiplications and
sines. Only the translator on the laptop knows `asm`. `CC` on the V16 does not.

`fast` before a function (`fast void drive(int c) { ... }`) copies short assembly functions into it instead of calling
them: those of at most 16 instructions that end with `RET` or `JMP`, do not use the stack, and jump only to their own
labels. The copy does exactly what the call did, because the function may only change R0 to R3 anyway; it saves the
`CALL` and `RET` (about 12 cycles) at the price of more words. Results do not change: `tests/test_compiler.py` compares
both, and V16 Racing produces the same race, bit for bit. Only the translator on the laptop knows `fast`.

## Libraries

**core** — always there

| | |
|---|---|
| Terminal | `putc(c)` `puts(s)` `putn(n)` `cls()` `ink(colour)` `cell(x, y)` |
| Waiting | `key()` next key or 0, `wait_key()`, `frame()`, `held(code)`, `ticks()` milliseconds |
| Files | `open(path, mode)` `read(file, to, words)` `write(file, from, words)` `close(file)` `save_file(path, from, words)` `load_file(path, to, most)` `stat` `entry` `delete` `mkdir` `rename` `chdir` `folder` `path_of` `free_blocks()` |
| Programs | `run(path, argument)` `argument(to)` `exit(result)` `kill(process)` |
| Text | `length(s)` `copy(to, from)` `append(to, from)` `same(a, b)` `upper(c)` `number(n)` `signed_number(n)` `hexadecimal(n)` `parse(s)` |
| Numbers | `random(n)` 0 to n − 1, `absolute` `smaller` `larger` `below` `shift_left(v, n)` `shift_right(v, n)` |
| Memory | `move_words(to, from, n)` `clear(to, n)` |
| Devices | `tone(hertz, ms)` `hours()` `minutes()` `seconds()` |

`FAILED` is `0xFFFF`. Keys: `KEY_UP` `KEY_DOWN` `KEY_LEFT` `KEY_RIGHT` `KEY_ENTER` `KEY_ESC` `KEY_BACK` `KEY_TAB` `KEY_DELETE` `KEY_HOME` `KEY_END`
`KEY_PAGE_UP` `KEY_PAGE_DOWN` `KEY_CLOSE`, and `KEY_CTRL + 'S' - 64` for Ctrl+S.

**gfx** — drawing

| | |
|---|---|
| Shapes | `fill(x, y, w, h, colour)` `box(x, y, w, h, colour)` `line(x, y, to_x, to_y, colour)` `dot(x, y, colour)` `dot_at(x, y)` |
| Text | `text(x, y, s, colour)` `letter(x, y, c, colour)` `centred(y, s, colour)` `number_at(x, y, n, digits, colour)` `letters(size)` 1 to 4. Colour is ink + 16 × paper, or ink + `CLEAR` |
| Sprites | `sprites(data, x, y, w, h)` puts them into rows 384 to 510, `sprite(x, y, w, h, sx, sy)` draws one without its dots of colour 0, `stamp(..., colour)` its shape |
| Pages | `pages()` `flip()` |
| Colours | `BLACK NAVY GREEN TEAL MAROON PURPLE BROWN SILVER GREY BLUE LIME CYAN RED PINK YELLOW WHITE`, `palette(colour, red, green, blue)` with 0 to 31 |

**ui** — includes gfx. `wait_event()` and `event()` return `KEY`, `PRESS`, `RELEASE`, `WHEEL_UP`, `WHEEL_DOWN` or `NOTHING`, with details in `ev_key`,
`ev_x`, `ev_y` and `ev_button`. `inside(x, y, w, h)` asks whether the event was there. `button`, `status`, `ask(question, to, most)`, `ending(name, extension)`,
`mouse_x()`, `mouse_y()`, `pressed()`.

**game** — includes ui. `load_best(path)` and `save_best()` with `score`, `best` and `difficulty`; `title(name, help1, help2)`, `panel`, `show_score()`, `message`,
`over(won)`, `pause_or_leave(key)`.

**doc** — a document with a name: `doc_given` `doc_open` `doc_save` `doc_question` `doc_title`.

**wide** — numbers of 32 bits in `w_high` and `w_low`: `wide_add` `wide_subtract` `wide_product` `wide_divide` `wide_text`, and `ratio(a, b, c)` = a × b / c.

**trig** — `sine(a)` and `cosine(a)`: a full turn is 256, the result −256 to 256. `scaled(v, by)` = v × by / 256.

The libraries are short VC files in `system/lib`, and the programs in `apps/os` are the best examples: *2048* is a small
game, *Units* a small tool, *Notes* uses documents.
