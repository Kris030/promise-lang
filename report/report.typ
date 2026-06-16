#set document(
  author: "Bácskai Kristóf",
  date: datetime(
    year: 2026,
    month: 6,
    day: 3,
  ),
  
  title: [ First-class verification for dummies ],
)

#set page(
  paper: "a4",
  header: align(right)[ #context document.title ],
  numbering: "1.",
)

#set heading(numbering: "1.")
#show heading: set align(center)
#show heading: smallcaps
// #show heading.where(level: 1): set heading(supplement: [Chapter])

#set text(size: 14pt)
#set par(
  // first-line-indent: 1em,
  justify: true,
)

#show link: set text(fill: blue, weight: 700)
#show link: underline

// if links have a custom body or are emails, add a footnote for the url
#show link: l => [
  #l
  #if (
    type(l.dest) == str
      and not l.dest.starts-with("mailto:")
      and not (
        type(l.body) == content and l.body.has("text") and type(l.body.text) == str and (l.body.text == l.dest)
      )
  ) {
    footnote[#l.dest]
  }
]

// #show ref: set text(red)
#show footnote: set text(black)

#show title: set align(center)
#show title: set block(below: 1.2em)

#set terms(separator: [: ])

#show raw: set text(font: "Fira Code")

#show figure.where(kind: "listing"): set figure(supplement: text("Listing" /* , fill: red */))
// #show figure.where(kind: image): set figure(supplement: text("Figure", fill: red))

#show figure: set figure(numbering: (.., n) => text(str(n) /* , fill: red */))

#show "PromiseLang": `PromiseLang`
#show "SMT-LIB": `SMT-LIB`
#show "Langium": `Langium`
#show "VS Code": `VS Code`
#show "Dafny": `Dafny`
#show "Lean": `Lean`
#show "Z3": `Z3`

#title()

#grid(
  columns: (1fr, 1fr),
  
  align(center)[
    Bácskai Kristóf \
    BME MIT FTSRG \
    #link("mailto:kristof.bacskai03@gmail.com")
  ],
  
  align(center)[
    Zavada Ármin Zsolt \
    BME MIT FTSRG \
    #link("mailto:zavadaarmin@edu.bme.hu")
  ],
)

#include "abstract.typ"

#include "context.typ"
#include "motivation.typ"
#include "solution.typ"
#include "next-steps.typ"
#include "summary.typ"

// #pagebreak()
// #outline()
