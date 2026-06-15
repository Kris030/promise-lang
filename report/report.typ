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

#set text(size: 14pt)
#set par(
  first-line-indent: 1em,
  justify: true,
)

#show link: set text(fill: blue, weight: 700)
#show link: underline

#show ref: set text(red)
#show footnote: set text(black)

#show title: set align(center)
#show title: set block(below: 1.2em)

#set terms(separator: [: ])

#show raw: set text(font: "Fira Code")

// #show figure.where(kind: image): fig => {
//   if (fig.body.func() == image and type(fig.body.source) == str and fig.body.source.ends-with(".svg")) {
//     figure(
//       fig.body,

// supplement: text("Listing"),
// kind: "listing",

//       numbering: fig.numbering,
//       placement: fig.placement,
//       caption: fig.caption,
//     )
//   } else {
//     fig
//   }
// }

// #counter(
//   figure.where(kind: "listing"),
// ).update(0)

// #counter(
//   figure.where(kind: image),
// ).update(0)


/*
#show "Langium": _ => box(
  image(
    "res/langium.png",
    height: 0.7em,
  ),
  baseline: 20%,
)

#show "PromiseLang": _ => box[
  #box(image(
    "res/logo.svg",
    height: 0.7em,
  ))
  `PromiseLang`
] */

#show "PromiseLang": _ => `PromiseLang`
#show "Langium": _ => `Langium`
#show "Dafny": _ => `Dafny`
#show "Lean": _ => `Lean`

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
#include "conclusion.typ"



