#import "language-design.typ" as languageDesign
#import "verification.typ" as verification

= Solution

As discussed before, the problems to be solved are integration and learning curve.
On the former issue, many projects have reached success by creating languages that natively support verification techniques, mostly contracts.

Contracts are predicates (or first order logical expressions in more complex cases) usually placed on functions, parameterized with their arguments and return value.
They are an intuitive way to think about constraints and therefore this paper's proposed solution relies on them as well.
Creating languages that have first-class support for contracts has been proven to be an effective way of having great tooling and a good developer experience.
However they are often too unfamiliar or hard for everyday tasks, because they .

#figure(
  image("res/dafny.svg"),
  caption: [Dafny example.],
) <codeExampleDafny>

```lean
def nextOdd (k : Nat) :
    { n : Nat // n % 2 = 1 ∧ (n = k v n = k + 1) } where
  val := if k % 2 = 1 then k else k + 1
  property := by
    by_cases k % 2 = 1 <;>
    simp [*] <;> omega
```

#languageDesign

#verification
