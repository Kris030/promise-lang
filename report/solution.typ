= Solution <solution>

As discussed before, the problems to be solved are integration and learning curve.
On the former issue, many projects have reached success by creating languages that natively support verification techniques, mostly contracts.

Contracts are predicates (or first-order logical expressions in more complex cases) usually placed on functions, parameterized with their arguments and return value.
They are an intuitive way to think about constraints and therefore this paper's proposed solution relies on a version of them as well.
Creating languages that have first-class support for contracts has been proven to be an effective way of having great tooling and a good developer experience.
However they are often too unfamiliar or hard for everyday tasks, because they approach language design from a mathematician's perspective.
For example, the Lean language reads very different from popular languages as is apparent in @codeExampleLean.
For a milder example the, Dafny can be seen in @codeExampleDafny, but it still has an unusual `witness` clause.

#grid(
  gutter: 2em,
  
  [#figure(
    kind: "listing",
    image("res/lean.svg"),
    caption: [
      A function returning the next odd integer in the Lean language.
      A postcondition describes the result's relation to the input.
    ],
  ) <codeExampleLean>],
  
  [#figure(
    kind: "listing",
    image("res/dafny.svg"),
    caption: [ An odd integer type declared in the Dafny language. ],
  ) <codeExampleDafny>],
)

These languages can prove many useful properties, complete programs #footnote[
  `CompCert` (https://compcert.org) is a compiler for `C`.
  It has been formally verified using `Coq` so that its output is formally guaranteed to semantically equivalent to the source `C` code.
] or even mathematical theorems #footnote[
  `Lean` is being used to prove Fermat's Last Theorem: https://lean-lang.org/use-cases/flt/
], however this is precisely what makes them unappealing for the average developer.
There is a clear pattern of languages having complex, fine-grained support for verification being more powerful but less general, and in contrast simpler solutions being more general. // TODO: citation needed?
Reducing their expressive power could make them more accessible and this is the route this paper aims to take.
For the sale of simplicity #footnote[An implementation in Rust would be the most ideal case, but is out of scope.] a new, stripped down language called PromiseLang is created to test the approach.

#include "language-design.typ"
#include "verification.typ"

== Implementation

PromiseLang is built using #link("https://langium.org/")[#box(image("res/langium.png", height: 0.7em), baseline: 20%)] for ease of development.
Langium provides an easy way to create grammars, solve cross-references in the language and it also automatically generates an LSP server and a VS Code extension for the language. Though not completely implemented yet, promises are translated to #link("https://smt-lib.org/")[SMT-LIB] expressions and passed to a #link("https://github.com/z3prover/z3")[Z3] backend #footnote[Because SMT-LIB is used, the backend can freely be changed.].
