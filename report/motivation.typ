= Motivation <motivation>

Mistakes are best caught early, as the later they are identified, the more costly they are to fix.
For software, the earliest possible moment a (logical) mistake can get caught is when the code is getting written #footnote[This assumes a correctly chosen system architecture, which is out of scope for this work.].
This requires a well-integrated and fast development feedback loop, where the developer can immediately get notified if a mistake is made.
Software development has a lot of great examples for these types of improvements, most notably, the evolution of type systems, which themselves are a kind of constraint on programs.
Another great, recent example is the Rust programming language, which by incorporating memory safety in the form of borrow checking as a language feature, has shown that more complex types of verification are possible with instant feedback.

Despite general formal verification techniques and tools existing, and their proven track record in critical systems, their adoption is lacking in non-critical applications.
Their failure to do so can generally be classified into two categories: lack of ergonomics and a steep learning curve. // TODO: need citation

In the former category tools are not necessarily difficult to use (although that is usually true as well), but they are not directly integrated into the development environment. This causes friction in everyday usage (for example, that the user has to use multiple programs at once) and leads to the tool being only used when really necessary.

The latter category consists of tools that are simply too complex or require too much prior knowledge to use. Many projects similar to the one described in this paper fall into this category, because they assume that programmers know or are willing to learn the mathematical concepts needed for the usage of the tool.
