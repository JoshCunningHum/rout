; The variables of a space for its script nodes: `vars.health`. They keep their types, since formulas count on that.
class RoutVars {
  ; Each one is `[name, where the space has it, type]`, and for a dictionary also what its values have to be.
  __New(space, variables) {
    for variable in variables
      RoutVars.Add(this, space, variable*)
  }

  static Add(vars, space, name, key, type, values := "") {
    vars.DefineProp(name, {
      Get: (*) => type = "boolean" ? space.%key% = true : space.%key%,
      Set: (self, value) => space.%key% := RoutVars.Checked(name, value, type, values)
    })
  }

  static Checked(name, value, type, values := "") {
    switch type {
      case "number":
        if IsNumber(value)
          return Number(value)
      case "text":
        if !IsObject(value)
          return String(value)
      case "boolean":
        if value is RoutBool
          return value.isTrue
        if value is Number && (value = 0 || value = 1)
          return value = 1
      case "list":
        if value is Array
          return value
      case "dictionary":
        if value is Map
          value := RoutDictionary.From(value)
        if value is RoutDictionary
          return values ? RoutValue.NeedValues(value, values) : value
      case "color":
        if value is String && value ~= "i)^#[\da-f]{6}$"
          return value
      case "position":
        if value is RoutPosition
          return RoutValue.Settled(value)
      case "region":
        if value is RoutRegion
          return RoutValue.Settled(value)
    }
    throw TypeError("vars." name " needs a " type)
  }
}
