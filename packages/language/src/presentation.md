# Előadás

## Context
- bonyolult, gyors fejlesztés, hibák drágák - gyors észrevétel, dev loop

# Motivation:
- léteznek ilyen eszközök, nyelvek
- de domain specifikus eszközök - akadémai, sok előtudás
- jó lenne first class, egységsugarú mérnök is tudja
- vannak, de nem ergonómikusak (java pathfinder)
- lista: Dafny, Lean, stb

# Challange:
- mint a rust, csak formal verif
- first class, ergonomikus, de könnyen megérthető (nincs akadémiai sallang)
- nem a komplett program verifikációja a cél, hanem egyszerű feltételezések, amiknek a betartásában segít a compiler

# Solution:
- nyelv bemutatása: szintaxis
- összehasonlítás C-vel, hol a hiba?
- verification pointok, hiba javítása
- Z3-al implementáció, de lehet más backend (smtlib) (egyszerű, mature, tech stack)

# Evaluation: majd szakdoga

# Next steps:
- implementáció befejezése: konkrétan mi hiányzik
- lehet kipróbáltatni emberekkel, AI-val
- más solverrel kipróbálni

# Summary:
- challange
- solution
- next steps
- zárógondolatok: kész munka következménye
- kérdések
