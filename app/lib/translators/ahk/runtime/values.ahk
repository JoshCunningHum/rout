; What formulas need that AHK does differently: text compares without upper and lower case, lists count from 0,
; and true and false aren't numbers.

; True and false inside a list, where nothing else tells them from 1 and 0.
class RoutBool {
  __New(isTrue) {
    this.isTrue := isTrue
  }
}

; `from` is `window`, `desktop` or the name of a screen. Empty takes over what it's calculated with.
class RoutPosition {
  __New(x, y, from := "") {
    this.x := x
    this.y := y
    this.from := from
  }
  numbers => [this.x, this.y]
}

class RoutRegion {
  __New(left, top, right, bottom, from := "") {
    this.left := left
    this.top := top
    this.right := right
    this.bottom := bottom
    this.from := from
  }
  numbers => [this.left, this.top, this.right, this.bottom]
}

; `{'hp': 50}`. It never changes, so two variables can have the same one. Keys stay in the order they were added, and 1 and
; "1" are two keys: a Map sorts its keys, and turns decimal numbers into text.
class RoutDictionary {
  ; A key, its value, another key, and so on. The last one wins.
  __New(pairs*) {
    this.keys := []
    this.items := Map()
    loop pairs.Length // 2
      this.Put(pairs[A_Index * 2 - 1], pairs[A_Index * 2])
  }

  ; Also with what is in each Map in it.
  static From(source) {
    result := RoutDictionary()
    for key, value in source
      result.Put(key, value is Map ? RoutDictionary.From(value) : value)
    return result
  }

  static IdOf(key) {
    if key is Number
      return "n" RoutValue.NumberText(key)
    if key is String
      return "t" key
    throw TypeError("A key needs to be text or a number, not a " RoutValue.TypeOf(key))
  }

  ; Only while it's being made.
  Put(key, value) {
    id := RoutDictionary.IdOf(key)
    if !this.items.Has(id)
      this.keys.Push(key)
    this.items[id] := value
  }

  Count => this.keys.Length
  Has(key) => this.items.Has(RoutDictionary.IdOf(key))
  Get(key, fallback) => this.items.Get(RoutDictionary.IdOf(key), fallback)
  __Item[key] {
    get {
      if !this.Has(key)
        throw UnsetItemError("There is no key " RoutDictionary.Named(key))
      return this.items[RoutDictionary.IdOf(key)]
    }
  }
  static Named(key) => key is Number ? RoutValue.NumberText(key) : "'" key "'"

  ; `for key, value in dictionary`
  __Enum(*) {
    next := this.keys.__Enum(1)
    return (&key := "", &value := "") => next(&key) && (value := this[key], true)
  }

  ; New ones, with a change.
  With(pairs*) {
    result := RoutDictionary()
    result.keys := this.keys.Clone()
    result.items := this.items.Clone()
    loop pairs.Length // 2
      result.Put(pairs[A_Index * 2 - 1], pairs[A_Index * 2])
    return result
  }
  Without(key) {
    removed := RoutDictionary.IdOf(key)
    result := RoutDictionary()
    for other, value in this
      if RoutDictionary.IdOf(other) != removed
        result.Put(other, value)
    return result
  }
}

class RoutValue {
  ; Types

  static Truth(isTrue) {
    static yes := RoutBool(true), no := RoutBool(false)
    return isTrue ? yes : no
  }

  static TypeOf(value) {
    if value is Number
      return "number"
    if value is String
      return "text"
    if value is RoutBool
      return "boolean"
    if value is RoutPosition
      return "position"
    if value is RoutRegion
      return "region"
    if value is RoutDictionary
      return "dictionary"
    return "list"
  }

  ; For something out of a list. rout never turns one type into another by itself.
  static Need(value, type) {
    if !RoutValue.IsType(value, type)
      throw TypeError("This needs a " type ", not a " RoutValue.TypeOf(value))
    return type = "boolean" ? value.isTrue : value
  }
  static IsType(value, type) => RoutValue.TypeOf(value) = type || type = "color" && value is String && value ~= "i)^#[\da-f]{6}$"

  ; For a dictionary that a variable keeps, which can say what its values have to be.
  static NeedValues(dictionary, types) {
    for key, value in dictionary {
      isRight := false, wanted := ""
      for type in types {
        isRight := isRight || RoutValue.IsType(value, type)
        wanted .= (A_Index > 1 ? " or " : "") type
      }
      if !isRight
        throw TypeError("The key " RoutDictionary.Named(key) " needs a " wanted ", not a " RoutValue.TypeOf(value))
    }
    return dictionary
  }

  static Text(value) {
    switch RoutValue.TypeOf(value) {
      case "text": return value
      case "number": return RoutValue.NumberText(value)
      case "boolean": return value.isTrue ? "true" : "false"
      case "list": return "[" RoutValue.Join(value, ", ") "]"
      case "dictionary":
        pairs := ""
        for key, item in value
          pairs .= (A_Index > 1 ? ", " : "") RoutValue.Text(key) ": " RoutValue.Text(item)
        return "{" pairs "}"
      default: return "(" RoutValue.Join(value.numbers, ", ") ")"
    }
  }

  ; `500` and not `500.0`, and the shortest text for a decimal number that is still exact.
  static NumberText(number) {
    if number is Integer
      return String(number)
    if Abs(number) < 1000000000000000 && number = Floor(number)
      return String(Integer(number))
    loop 3 {
      text := Format("{:." (14 + A_Index) "g}", number)
      if text + 0 = number
        break
    }
    ; `1e-7` and not `1e-07`.
    return RegExReplace(text, "e([+-])0+", "e$1")
  }

  static ToNumber(text, fallback := "") {
    text := Trim(text, " `t`r`n")
    if text ~= "^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$"
      return StrLen(text) > 18 ? Float(text) : Number(text)
    if fallback = ""
      throw ValueError("This text is not a number")
    return fallback
  }

  ; Comparing

  static Equal(a, b, matchCase := false) {
    type := RoutValue.TypeOf(a)
    if type != RoutValue.TypeOf(b)
      return false
    switch type {
      case "number": return a = b
      case "boolean": return a.isTrue = b.isTrue
      case "text":
        return matchCase ? StrCompare(a, b, true) = 0 : StrCompare(StrLower(a), StrLower(b), true) = 0
      case "list":
        if a.Length != b.Length
          return false
        for index, item in a
          if !RoutValue.Equal(item, b[index], matchCase)
            return false
        return true
      case "dictionary":
        if a.Count != b.Count
          return false
        for key, item in a
          if !b.Has(key) || !RoutValue.Equal(item, b[key], matchCase)
            return false
        return true
    }
    if a.from != b.from && a.from != "" && b.from != ""
      a := RoutScreen.OnDesktop(a), b := RoutScreen.OnDesktop(b)
    others := b.numbers
    for index, number in a.numbers
      if number != others[index]
        return false
    return true
  }

  static Contains(text, part, matchCase := false) {
    if part = ""
      return true
    return matchCase ? InStr(text, part, true) > 0 : InStr(StrLower(text), StrLower(part), true) > 0
  }
  static StartsWith(text, part, matchCase := false) => RoutValue.Equal(SubStr(text, 1, StrLen(part)), part, matchCase)
  static EndsWith(text, part, matchCase := false) => StrLen(text) >= StrLen(part) && RoutValue.Equal(SubStr(text, StrLen(text) - StrLen(part) + 1), part, matchCase)

  ; Calculating with positions, regions, and what comes out of a list

  static Add(a, b) => RoutValue.Calculate(a, b, "+")
  static Subtract(a, b) => RoutValue.Calculate(a, b, "-")
  static Multiply(a, b) => RoutValue.Calculate(a, b, "*")
  static Divide(a, b) => RoutValue.Calculate(a, b, "/")
  static Negate(a) => RoutValue.Calculate(a, -1, "*")

  static Calculate(a, b, operator) {
    typeA := RoutValue.TypeOf(a), typeB := RoutValue.TypeOf(b)
    if operator = "+" && (typeA = "text" || typeB = "text")
      return RoutValue.Text(a) . RoutValue.Text(b)
    if typeA = "number" && typeB = "number"
      return RoutValue.OfNumbers(a, b, operator)
    isVectorA := typeA = "position" || typeA = "region"
    isVectorB := typeB = "position" || typeB = "region"
    isScale := operator = "*" || operator = "/"
    if isScale && isVectorA && typeB = "number"
      return RoutValue.Rebuilt(a, (number, *) => RoutValue.OfNumbers(number, b, operator), a.from)
    if operator = "*" && isVectorB && typeA = "number"
      return RoutValue.Rebuilt(b, (number, *) => a * number, b.from)
    if isScale || !isVectorA || typeA != typeB
      throw TypeError(operator " can't be used with a " typeA " and a " typeB)
    others := b.numbers
    return RoutValue.Rebuilt(a, (number, index) => RoutValue.OfNumbers(number, others[index], operator), a.from != "" ? a.from : b.from)
  }

  static OfNumbers(a, b, operator) {
    switch operator {
      case "+": return a + b
      case "-": return a - b
      case "*": return a * b
      case "/": return a / b
    }
  }

  static Rebuilt(vector, change, from) {
    numbers := []
    for index, number in vector.numbers
      numbers.Push(change(number, index))
    numbers.Push(from)
    return vector is RoutPosition ? RoutPosition(numbers*) : RoutRegion(numbers*)
  }

  ; `[1, 2, ...$pos]` as a list, position or region. Each part is a list, or a position or region with its numbers.
  ; The result is measured from what those are, or from the desktop when they differ.
  static Spread(type, parts*) {
    from := "", isMixed := false
    for part in parts {
      if !(part is Array || part is RoutPosition || part is RoutRegion)
        throw TypeError("... can't be used with a " RoutValue.TypeOf(part))
      if part is Array || part.from = ""
        continue
      isMixed := isMixed || from != "" && from != part.from
      from := part.from
    }
    isMixed := isMixed && type != "list"
    result := []
    for part in parts {
      if isMixed && !(part is Array)
        part := RoutScreen.OnDesktop(part)
      for item in part is Array ? part : part.numbers
        result.Push(item)
    }
    if type = "list"
      return result
    result.Push(isMixed ? "desktop" : from)
    return type = "position" ? RoutPosition(result*) : RoutRegion(result*)
  }

  ; What a variable keeps is measured from the focused window when nothing else was said.
  static Settled(vector) => vector.from = "" ? RoutValue.Rebuilt(vector, (number, *) => number, "window") : vector

  static Random(min, max) => Random(Float(min), Float(max))

  ; Text

  static Length(value) => value is Array ? value.Length : value is RoutDictionary ? value.Count : StrLen(RoutValue.Need(value, "text"))
  static Replace(text, find, with) => find = "" ? text : StrReplace(text, find, with, true)

  ; Counts from 0. Below 0 counts from the end.
  static Slice(text, start, end := "") {
    length := StrLen(text)
    end := end = "" ? length : end
    start := Integer(start < 0 ? Max(length + start, 0) : Min(start, length))
    end := Integer(end < 0 ? Max(length + end, 0) : Min(end, length))
    return end > start ? SubStr(text, start + 1, end - start) : ""
  }

  ; The `)` ends the options, so one in the pattern is never read as options.
  static RegexTest(text, pattern) => RegExMatch(text, ")" pattern) > 0
  static RegexMatch(text, pattern, group := 0) {
    if !RegExMatch(text, ")" pattern, &found)
      return ""
    if group < 0 || group > found.Count
      throw ValueError("The pattern has no group " RoutValue.Text(group))
    return found[Integer(group)]
  }

  ; Positions and regions

  static Distance(a, b) {
    a := RoutScreen.OnDesktop(a), b := RoutScreen.OnDesktop(b)
    return Sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
  }
  static AreaAroundPoint(position, radius, radiusY := "") {
    high := radiusY = "" ? radius : radiusY
    return RoutRegion(position.x - radius, position.y - high, position.x + radius, position.y + high, position.from)
  }
  ; `changes` has the place of a side, counted from 0, and its new value, for each side that changes.
  static SetSides(region, changes*) {
    numbers := region.numbers
    loop changes.Length // 2
      numbers[RoutValue.PlaceIn(numbers, changes[A_Index * 2 - 1])] := changes[A_Index * 2]
    numbers.Push(region.from)
    return RoutRegion(numbers*)
  }
  ; The same numbers, so it can be another spot on the screen.
  static SetFrom(place, from) {
    if !(place is RoutPosition || place is RoutRegion)
      throw TypeError("This needs a position or region, not " RoutValue.Text(place))
    return RoutValue.Rebuilt(place, (number, *) => number, from)
  }
  static Center(region) => RoutPosition((region.left + region.right) / 2, (region.top + region.bottom) / 2, region.from)
  static Width(region) => region.right - region.left
  static Height(region) => region.bottom - region.top
  static RandomPoint(region) => RoutPosition(
    Random(Ceil(region.left), Max(Ceil(region.left), Ceil(region.right) - 1)),
    Random(Ceil(region.top), Max(Ceil(region.top), Ceil(region.bottom) - 1)),
    region.from
  )
  static ContainsPoint(region, position) {
    region := RoutScreen.OnDesktop(region), at := RoutScreen.OnDesktop(position)
    return at.x >= region.left && at.x < region.right && at.y >= region.top && at.y < region.bottom
  }

  ; `#ff8800`, where `place` is 1 for red, 2 for green and 3 for blue.
  static PartOfColor(color, place) => Integer("0x" SubStr(color, place * 2, 2))

  ; Lists. They never change, so two variables can have the same one.

  ; Also one of the numbers of a position or region, or the value of a key.
  static At(from, index) {
    if from is RoutDictionary
      return from[index]
    if !(from is Array || from is RoutPosition || from is RoutRegion)
      throw TypeError("[ ] can't be used with a " RoutValue.TypeOf(from))
    items := from is Array ? from : from.numbers
    return items[RoutValue.PlaceIn(items, RoutValue.Need(index, "number"))]
  }
  static PlaceIn(list, index) {
    if index != Floor(index) || index < 0 || index >= list.Length
      throw IndexError("There is no item " RoutValue.Text(index))
    return Integer(index) + 1
  }
  static Push(list, item) {
    result := list.Clone()
    result.Push(item)
    return result
  }
  static SetAt(list, index, item) {
    result := list.Clone()
    result[RoutValue.PlaceIn(list, index)] := item
    return result
  }
  static RemoveAt(list, index) {
    result := list.Clone()
    result.RemoveAt(RoutValue.PlaceIn(list, index))
    return result
  }
  static Includes(list, item) {
    for other in list
      if RoutValue.Equal(other, item)
        return true
    return false
  }
  static Join(list, separator) {
    result := ""
    for index, item in list
      result .= (index > 1 ? separator : "") . RoutValue.Text(item)
    return result
  }
  static Split(text, separator) => text = "" ? (separator = "" ? [] : [""]) : StrSplit(text, separator)

  ; Dictionaries

  static SetKey(dictionary, pairs*) => dictionary.With(pairs*)
  static RemoveKey(dictionary, key) => dictionary.Without(key)
  static HasKey(dictionary, key) => dictionary.Has(key)
  static GetKey(dictionary, key, fallback) => dictionary.Get(key, fallback)
  static Keys(dictionary) => dictionary.keys.Clone()
  static Values(dictionary) {
    result := []
    for key, value in dictionary
      result.Push(value)
    return result
  }
  ; `{...$stats, 'hp': 50}`. The last one wins.
  static Merge(parts*) {
    result := RoutDictionary()
    for part in parts
      for key, value in part
        result.Put(key, value)
    return result
  }

  ; Time

  ; In ms since 1970.
  static Now() {
    DllCall("GetSystemTimeAsFileTime", "Int64*", &time := 0)
    return time // 10000 - 11644473600000
  }
}
