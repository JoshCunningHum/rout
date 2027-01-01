# Values and formulas

Any field that can change while a flow runs takes a formula: Set Var, Log, both sides of a comparison, the value and cases
of a Switch, and most action parameters. A plain number or text is just the shortest formula.

```txt
500
$laps + 1
$value + ' is what is stored in value'
$health < $threshold * 2
get_x($enemy) + 10
```

Formulas look like JavaScript, with `$` in front of variables.

## Data types

| Type | Example | Notes |
| --- | --- | --- |
| `text` | `'gg wp'` | Single or double quotes |
| `number` | `42`, `0.5` | |
| `boolean` | `true` | Also the result of any condition |
| `position` | `[100, 200]`, `position(100, 200)` | Knows [what it's measured from](./windows-and-screens.md#positions) |
| `region` | `[0, 0, 400, 300]`, `region(0, 0, 400, 300)` | Left, top, right, bottom, measured like a position |
| `color` | `#ff8800` | |
| `list` | `{1, 'two', true}` | Can hold any type, including other lists |
| `dictionary` | `{'hp': 50, 1: 'sword'}` | [Keys with values](#dictionaries) |

A variable has one type, chosen when it's created. A dictionary also says [which types its values can have](#what-the-values-can-be).

As in AHK, variables live as long as the script. They keep their values from one flow to the next, and go back to their
initial value when the script [restarts](./running.md#editing-a-live-space).

## Operators

| Operators | Work on |
| --- | --- |
| `+` | Two numbers, two positions, two regions, or joining when either side is text |
| `-` | Two numbers, two positions or two regions. In front of one, it turns the sign around |
| `*` `/` `%` | Numbers. `*` and `/` also scale a position or region by a number |
| `==` `!=` | Two values of the same type. Text ignores upper and lower case |
| `contains` `startsWith` `endsWith` | Text, such as `$title contains 'Ranked'` |
| `<` `<=` `>` `>=` | Numbers |
| `&&` `\|\|` `!` | Booleans |
| `$stats['hp']` `$stats.hp` | The value of a key in a dictionary |
| `$list[0]` | One item of a list, counted from 0. Also one number of a position (x, y) or region (left, top, right, bottom) |

Joining turns the other side into text, whatever its type: `'At ' + $pos` gives `At (100, 200)`.

That is the only automatic conversion, which is where rout differs from JavaScript. `'5' * 2` and `'5' == 5` are errors
that suggest `to_number()`. Text read from the screen looks like a number easily, and a silent mix-up is hard to find.

They are worked out in the usual order: `( )`, then `*` `/` `%`, then `+` `-`, then comparisons, `&&` and `||`. Operators
in the same group go from left to right.

### Calculating with positions and regions

`[x, y]` is a position and `[left, top, right, bottom]` a region. Each number can be a formula of its own:

```txt
$mouse_pos + [-10, $offset]
([0, 0] + $target) / 2
$area + [-5, -5, 5, 5]
```

- `+` and `-` work on each number with its counterpart, so both sides need the same size.
- `*` and `/` apply one number to all of them.
- In a calculation, `[ ]` takes over what the other side is measured from. On its own, it's measured from the focused
  window, like `position(x, y)`.
- What a list variable starts with has one item per line, written as here: `true`, `5`, `'text'`, `{1, 2}` or `position(40, 80)`. Text needs quotes, and
  nothing in it is calculated.
- `[ ]` is a position or region everywhere, also in a list: `{[1, 2], [3, 4]}` has two positions. Only right after a value it's an index, which can be any
  formula, such as `$list[length($list) - 1]`. A list is always in `{ }`.
- The wrong number of values, or a value that isn't a number, is a mistake.

### Spreading

`...` in `[ ]` or `{ }` puts in everything that a value has: 2 numbers for a position, 4 for a region, and the items of a list.

```txt
[...($target - [50, 50]), ...($target + [50, 50])]
[...$pos, 1920, 1080]
{...$list, 'one more'}
```

- The result is measured from the same point as the positions and regions in it. When those differ, it's measured from the desktop.
- A list can't be used like this for a position or region, since it isn't known how long it is.
- It only works directly in `[ ]` and `{ }`, and not for what goes into a function.

## Dictionaries

`{ }` with a key before each value is a dictionary. Both can be any formula:

```txt
{'hp': 50, 'slot-' + $n: 'sword', $name: 2, 0: {1, 2}}
$stats.hp
$stats['slot-1']
$stats[$key]
```

- **Keys** are text or numbers, and never turned into each other: `1` and `'1'` are two keys. So are `'HP'` and `'hp'`, unlike with `==`.
- **A dot** works for a key that looks like a name. Others need `[ ]`.
- **Reading a key that isn't there ends the flow.** `has_key($stats, 'hp')` asks first, and `get_key($stats, 'hp', 0)` has a fallback.
- **To change a key,** set `$stats` to `set_key($stats, 'hp', 50)`, which adds it when it isn't there. `remove_key($stats, 'hp')` takes one out.
- **Keys stay in the order they were added,** also in `keys()` and `values()`. The order doesn't matter for `==`.
- **The last one wins** when a key is there twice, so `{...$stats, 'hp': 50}` changes one and keeps the others.
- `{0: 'a', 1: 'b'}` isn't a list, even though `[0]` gives the same for both.
- `{}` is a dictionary where one is needed, and a list anywhere else. `{...$value}` is what `$value` is.

### What the values can be

A variable can say which types its values have, such as `Dictionary<number, text>`. Without any, they can be anything.

- With one type, `$stats.hp` has that type while editing. With several, something is only a mistake when none of them fits, and the script finds out the rest.
- A value of another type is a mistake in Set variable, and ends the flow when it only shows while it runs.

### What it starts with

One key and value per line, as in `{ }`. These are formulas too. The script gets what they give, so they are worked out once:

- Another variable has what it starts with, and never what a flow sets later. A parameter can also use the other parameters of its function.
- What only a running flow knows, such as `mouse_position()`, `now()` and `random()`, is a mistake. So are variables that need each other, and the same key twice.
- Renaming a variable changes it in these lines too.

## Functions

| Group | Functions |
| --- | --- |
| Number | `round(n)` `floor(n)` `ceil(n)` `abs(n)` `min(a, b)` `max(a, b)` `random(min, max)` |
| Text | `length(text)` `upper(text)` `lower(text)` `trim(text)` `replace(text, find, with)` `slice(text, start, end)` |
| Matching | `equals_exact(a, b)` `regex_test(text, pattern)` `regex_match(text, pattern, group)` |
| Convert | `to_text(value)` `to_number(text, fallback)` |
| Position | `position(x, y, from)` `get_x(pos)` `get_y(pos)` `distance(a, b)` |
| Region | `region(left, top, right, bottom, from)` `center(region)` `width(region)` `height(region)` `area_around_point(pos, radius, radius_y)` `set_sides(region, index, value, ...)` `set_from(place, from)` `random_point(region)` `contains_point(region, pos)` |
| Color | `red(color)` `green(color)` `blue(color)` |
| List | `length(list)` `push(list, item)` `set_at(list, index, item)` `remove_at(list, index)` `includes(list, item)` `join(list, separator)` `split(text, separator)` |
| Dictionary | `length(dictionary)` `set_key(dictionary, key, value, ...)` `remove_key(dictionary, key)` `has_key(dictionary, key)` `get_key(dictionary, key, fallback)` `keys(dictionary)` `values(dictionary)` |
| Live | `mouse_position()` `pixel_color(pos)` `key_down(key)` `active_window_title()` `active_window_exe()` `now()` `hour()` `minute()` `weekday()` |

`from` can be left out. See [Positions](./windows-and-screens.md#positions).

`?` in the editor opens a list of all of them, with what they do and an example. Those texts are in
`app/lib/formula/functions.ts`.

These work the same in every script, whatever the language behind it does:

- `now()` is in milliseconds.
- `set_sides($region, 1, 50, 3, 250)` gives a new region with the top at 50 and the bottom at 250. `$region` itself doesn't change. What the region is measured from stays the same, which
  `[$region[0], 50, $region[2], 250]` loses: that is measured from the focused window.
- `set_from($region, 'main')` gives the same numbers, measured from the main screen. It works for a position too. It only says what the numbers
  mean, so it isn't the same spot anymore when the two start in different places.
- `area_around_point(pos, 200, 50)` goes 200 to the left and right, and 50 up and down. Without the last one, it's the same on every side.
- `weekday()` goes from 0 for Sunday to 6 for Saturday.
- `random(min, max)` has decimals. `round(random(1, 6))` gives whole numbers, with 1 and 6 half as often as the others.
- `slice(text, start, end)` counts from 0 and leaves out the character at `end`. Below 0 counts from the end.
- `round(n)` rounds halves away from zero, so `-2.5` gives `-3`.
- `==`, `contains` and `includes` ignore case. `replace`, `equals_exact` and patterns don't.

Functions return a new value and never change a variable. Only Set Var does. To add to a list, set
`$list` to `push($list, 5)`.

Some useful combinations:

- **Save the cursor and come back:** set `$before` to `mouse_position()`, click somewhere, then move to `$before`.
- **Repeat while a key is held:** loop while `key_down('<Space>')`.
- **Read a number from the screen:** `to_number(regex_match($text, '\d+', 0), 0)`.

## Writing a formula

The field works like a code editor:

- `$stats.` lists the keys that `$stats` starts with. A flow can add others.
- `$` lists the space's variables and the [parameters](./node-structure.md#functions) of the function it's in, and letters list the functions. Each suggestion shows its type, and a box
  next to the list says what the highlighted function does.
- Inside a function, a hint shows its parameters.
- Mistakes are underlined while typing, with the reason.
- Types that fit the field are listed first. A `wait` offers numbers before text.

## What is checked

Every field is checked while editing (`app/lib/nodes/validation.ts`). A mistake is still saved as typed. The field shows
the reason, and the node gets a red mark.

- A formula has to give the type its field needs, so a text variable in a position field is an error.
- A plain number has to be within the field's limits. What a formula gives is only known when it runs.
- A case of a Switch has to give the same type as the Switch's value.
- "Save … to" needs a variable of the type that is saved.
- A variable's name has letters, digits and `_`, doesn't start with a digit, and is used once. The same goes for parameters, but two functions
  can use the same name.
- Something empty isn't marked in the form. On the canvas, a field that is needed gets marked once the node isn't
  selected anymore.

## How it's stored

A space keeps formulas as the text you typed, so spaces and brackets stay as they were. In the
[program](./pipeline.md#program) each one is a tree (`app/lib/analyzer/values.ts`). `$health < $threshold * 2` becomes:

```mermaid
flowchart TD
  less["operation: <"] --> health["variable: health"]
  less --> times["operation: *"]
  times --> threshold["variable: threshold"]
  times --> two["literal: 2"]
```

| Value | Fields |
| --- | --- |
| `literal` | `type`, `value` |
| `variable` | `variableId` |
| `operation` | `operator`, `operands` |
| `call` | `function`, `args` |

- Renaming a variable changes `$old` to `$new` in every formula of the space, in the same undo step. That happens when you
  leave the name field, and not with a name that is taken or can't be used. `'$old'` in quotes stays.
- In the tree, variables have their id instead of their name.
- What a dictionary starts with is kept as its lines, and the program has the values they give.
- `{'hp': 50}` is a call to `dictionary`, with a call to `pair` for each key. `$stats.hp` is the same as `$stats['hp']`.
- `[40, 80]` is a call to `position`, and `{40, 80}` one to `list`. `...$pos` in it is a call to `spread`.
- Each [translator](./pipeline.md#translators) writes the tree in its own language, so nothing depends on AHK's syntax.
- Text that isn't a valid formula yet is saved too, and the node counts as having an error.

## When it runs

- A formula is worked out each time its node runs, so `random()` and `mouse_position()` give a new result every time.
- Type mistakes are found by the [analyzer](./pipeline.md#problems) while editing.
- Some mistakes only show at run time, such as dividing by zero or an item that isn't in the list. The flow then ends and
  the error is logged.

## Is it Turing complete?

Yes. If and Switch choose, Loop and Go to repeat, and Set Var remembers. Lists give a flow as much storage as it needs,
so any calculation can be built from nodes.

That also means rout can't always know whether a flow ever ends. The panic key stops one that doesn't.

## Regular expressions

Patterns use JavaScript's syntax. AHK's engine (PCRE) shares the common parts, such as `\d+`, `(a|b)` and `^start`. The
analyzer reports a pattern the chosen platform can't run. AHK comes first, so gaps on other platforms are fine for now.
