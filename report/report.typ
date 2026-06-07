#import "language-design.typ" as languageDesign
#import "verification.typ" as verification
#import "motivation.typ" as motivation
#import "abstract.typ" as abstract
#import "context.typ" as ctx

#set document(
  author: "Bácskai Kristóf",
  date: datetime(
    year: 2026,
    month: 6,
    day: 3,
  ),
  title: [ First-class compositional verification ],
)

#set page(
  paper: "a4",
  // margin: (x: 1.8cm, y: 1.5cm),
  header: align(right)[ #context document.title ],
  footer: align(center)[ #context here().page(). ],
)
#set heading(numbering: "1.")
#show heading: set align(center)
#show heading: smallcaps

#set text(size: 14pt)
#set par(justify: true)

#show link: set text(fill: blue, weight: 700)
#show link: underline

#show title: set align(center)
#show title: set block(below: 1.2em)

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

#abstract

#ctx

#motivation

#languageDesign

#verification

/ Term: description `asdt` "double"
  { let x = 1; x + 2 }
