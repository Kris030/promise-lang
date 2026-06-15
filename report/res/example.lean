def nextOdd (k : Nat) :
    { n : Nat // n % 2 = 1 ∧ (n = k + 1 ∨ n = k + 2) } where
  val := if k % 2 = 1 then k + 2 else k + 1
  property := by
    by_cases k % 2 = 1 <;>
    simp [*] <;> omega
