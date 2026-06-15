== Verification <verification>

With these elements we have a simple, usable language.
However a language's simplicity doesn't eliminate the possibility of logical error when writing code.

// #figure(
//   image("res/range.svg", width: 50%),
//   caption: [A range type.],
// ) <codeExampleRange>



// #for r in read("../packages/language/src/generated/grammar-railroad-order.txt").split("\n") {
//   grid(
//     columns: (auto, 1fr),
//     align: horizon,
//     column-gutter: 1em,
//     r, image("../packages/language/src/generated/grammar-railroad/" + r + ".svg"),
//   )
// }
