= Context <ctx>

A growing set of problems are solved with software.
The amount of software being developed is large and continues to grow.
The advent of AI assisted programming further accelerates the amount of software written, often with even less supervision than before.

#let dfig = [
  #figure(
    image("res/devops.png"),
    caption: [Devops, a methodology for optimizing the speed of software delivery],
  ) <devops>
]

#let afig = [
  #figure(
    image("res/artemis.png"),
    caption: [NASA's Artemis II mission, a crewed flyby of the Moon],
  ) <artemis>
]

#grid(
  columns: (1fr, 1fr),
  align: horizon,
  gutter: 3.25em,
  dfig, afig,
)

Most tasks are not critical, the average user-facing application usually only causes frustration if not functioning correctly.
However some tasks require creating systems where failure imposes disproportionate costs (may lead to loss of life, loss of sensitive data, cause significant economic costs, or prevent the completion of a mission), and must be avoided, even if the cost of developing the system increases dramatically.
These systems are developed with very heavy emphasis on correctness, but humans, no matter how qualified, are prone to make mistakes.
Therefore many techniques and tools have been developed to verify these systems.
