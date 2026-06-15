== Verification <verification>

#let nullCheckFootnote = footnote[There are of course many other simpler ways of fixing this problem, with many modern languages implementing nullability as a language design element.]

With these elements the language is simple and usable.
However a language's simplicity doesn't eliminate the possibility of logical error when writing code.
In @codeExampleDivNo0Check it can be seen that this simple function is either incorrect or assumes it will never be called with `b=0`.
In the former case it is obvious that this is an issue to be fixed.
The second case could be either an optimization or the programmer didn't find it necessary to check this, as they deemed the function being called with `b=0` unlikely (essentially being "lazy").
This second case is dangereous, as can be seen from the #link("https://en.wikipedia.org/wiki/Null_pointer#History")["Billion Dollar Mistake"] of `null` references going unchecked #nullCheckFootnote.
As shown @codeExampleDivChecked even if the function branches on `b` being `0` the problems shifts as now it has to somehow signal that something went wrong either with some in-band value or some control flow structure (usually exceptions).

#grid(
  columns: (1fr, 1fr),
  column-gutter: 1em,
  align: horizon,
  
  [#figure(
    image("res/divNo0Check.svg"),
    caption: [An function that can cause a division by zero.],
    
    kind: "listing",
    supplement: [Listing],
  ) <codeExampleDivNo0Check>],
  
  [#figure(
    image("res/div0Checked.svg"),
    caption: [The divide-by-zero has been evaded, but what should the else branch do?],
    
    kind: "listing",
    supplement: [Listing],
  ) <codeExampleDivChecked>],
)

As stated before contracts are a good solution to this problem.
A contract can ensure that the function is never called with invalid values.
Most languages that support contracts opt to attach contracts to functions.
This however is where PromiseLang diverges, as its contracts are placed on variables' (function parameters are considered variables as well) and intermediate values' types.
In PromiseLang contracts are called promises, hence the name.
@codeExampleDivVPInlay shows that the compiler (invoked by the LSP server running in a VSCode extension) creates promises on expression where needed (in this case the `/` operator's right operand).
These points are called verification points.
Based on the compiler's support the issue can now be found (an error is emitted) and in @codeExampleDivFixed it is shown how an anonymous promise can be placed on the `b` parameter.
Syntactically anonymous promises are attached to types in the following manner: `T#{ pred($) }` where `T` is the type, `pred` is a predicate (can be an expression, not just a function call) and `$` is the subject of the promise.
The subject of the promise is the value or variable on which it is enforced.

#grid(
  columns: (1fr, 1fr),
  column-gutter: 1em,
  align: horizon,
  
  [#figure(
    image("res/divVPInlay.svg"),
    caption: [The VSCode extension shows the verification points.],
    
    kind: "listing",
    supplement: [Listing],
  ) <codeExampleDivVPInlay>],
  
  [#figure(
    image("res/divFixed.svg"),
    caption: [An anonymous promise is attached to `b`.],
    
    kind: "listing",
    supplement: [Listing],
  ) <codeExampleDivFixed>],
)

#figure(
  image("res/divNamedPromise.svg"),
  caption: [A named promise is created and is attached to `b`.],
  
  kind: "listing",
  supplement: [Listing],
) <codeExampleNamedPromise>

Named promises (@codeExampleNamedPromise) are useful when the promise is complicated or is used multiple times.
They are in the form #box[`promise T <name>(...args) => pred($, ...args);`] where `T` is the type to which the promise is attached to, can be provided when attached and `pred` is a predicate function of the subject and the arguments.

#let s = context counter(figure.where(kind: "listing")).at(here()).first() + 1
#let e = context counter(figure.where(kind: "listing")).at(locate(<afterListings>)).first()

Other examples where promises could be useful are shown in #{
  show underline: u => u.body
  show link: set text(fill: red, weight: "regular")
  
  link(<codeExampleRange>)[Listings #s -- #e]
}.

#grid(
  columns: (1fr, 1fr),
  gutter: 2em,
  align: horizon,
  
  [#figure(
    image("res/range.svg"),
    kind: "listing",
    supplement: [Listing],
    caption: [A range type where the end of the range has to be greater that the start.],
  )<codeExampleRange>],
  
  [#figure(
    image("res/betweenPromise.svg"),
    kind: "listing",
    supplement: [Listing],
    caption: [A promise requiring an integer being included in a range.],
  )<codeExamplBetweenPromise>],
  
  grid.cell(colspan: 2)[#figure(
    image("res/sqrtf.svg"),
    kind: "listing",
    supplement: [Listing],
    caption: [A square root function requiring the argument to be nonnegative and guaranteeing the output's square being the argument.],
  )<codeExamplBetweenPromise>],
)

#[] <afterListings>


