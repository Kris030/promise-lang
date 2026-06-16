== Language Design <langdesign>

PromiseLang's design goal is: try to create an ergonomic and easy-to-understand implementation of contracts in a general purpose imperative language.
Therefore, the language is kept as simple as possible in all other aspects.
Syntactically it is a `C`-like language, with similarity to `Rust` and other modern imperative languages, as can be seen from the `Hello World!` program in @codeExampleHelloWorld.

#figure(
  kind: "listing",
  [#image("res/helloWorld.svg")],
  caption: [Hello World in PromiseLang.],
) <codeExampleHelloWorld>

Notably, the language does not support generics, inheritance, lambdas, concurrency, parallelism, references, or pointers.
As the body of contracts has to be pure (i.e. has no side effects) the language keeps track of effectfulness using a simple system of colored functions: there are a few builtin functions marked as effectful (these are the only sources of side effects possible in the language) and this property is forcefully propagated up the call hierarchy at compile time.
This purity is needed so that contracts can only get invalidated at known points.

=== Types <langdesignTypes>

PromiseLang has only three data types: structs, arrays and functions.
Builtin types declared as memberless structs for simplicity:

#let ftntTwosComplement = [#footnote[Signed integers use the two's complement representation.] <ftntTwosComplement>]

/ `unit`: an empty type, returned by functions not given a return type.
/ `iN, uN` $|$ `N` $in { 8, 16, 32, 64, 128}$: signed #ftntTwosComplement and unsigned integers of width `N`.
/ `isize, usize`: signed @ftntTwosComplement and unsigned integers sized to the machine word size.
/ `f32, f64`: single- and double-precision floating point numbers (`IEEE 754`).
/ `char`: a Unicode codepoint #footnote[Represented as a 32-bit integer.].
/ `bool`: `true` or `false`.

#figure(
  kind: "listing",
  image("res/structDecl.svg"),
  caption: [A struct declaration in PromiseLang.],
) <codeExampleStructDecl>

As seen in @codeExampleStructDecl structs are simple data containers, they don't support inheritance, methods or other features.

#figure(
  [
    #grid(
      columns: (1.5fr, 1fr),
      column-gutter: 0.25em,
      align: horizon,
      image("../packages/language/src/generated/grammar-railroad/ArrayLiteral.svg"),
      image("../packages/language/src/generated/grammar-railroad/ArrayLitRepeat.svg"),
    )
  ],
  
  caption: [
    The syntax of array literals supports repeating the last element. This is because there's no implicit initialization in the language.
    #footnote[A railroad syntax diagram of array literal syntax.]
  ],
) <railroadArrayLit>

Arrays are indexed from `0` and their types can take two forms:
/ `[T; N]`: a statically sized array containing `N` instances of type `T`.
/ `[T]`: an array of type `T` that has a (fixed) size assigned to it when it's created.

The size of arrays can be queried using the `array_size(array)` operator.
String literals create a statically sized arrays of characters.

Function types take the form #box[`(a1: T1, a2: T2, ..., aN: TN) -> R`] where `aN` is an argument of the function instance with type `TN` and `R` is the return type.

=== Expressions, Statements, Control Flow, Side Effects <langdesignControlFlow>

Because of the similarity to other `C`-like languages, the description of expression syntax is omitted.
As for statements and control flow, there are the following types (the lack of `for` loops, `continue`, and `break` is the only difference from common `C`-like languages):
- Expression, assignment, and return statements
- Block statements
- If and else statements
- While loops and (unconditional) loops
