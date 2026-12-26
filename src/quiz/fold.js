// Folds the ways the same science gets written, for keyword bingo: CO₂ = CO2, 10⁻³ = 10^-3, − = -, π = pi.
// Mirrors fold() in supabase/functions/ai-mark/guard.ts (examiner check, 26 Dec); keep the two in step.
const GREEK = { 'α': 'alpha', 'β': 'beta', 'γ': 'gamma', 'δ': 'delta', 'ε': 'epsilon', 'θ': 'theta', 'λ': 'lambda',
  'μ': 'mu', 'π': 'pi', 'ρ': 'rho', 'σ': 'sigma', 'τ': 'tau', 'φ': 'phi', 'ω': 'omega', 'ν': 'nu', 'η': 'eta' };
export function fold(s) {
  return String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[−–—‒]/g, '-')
    .replace(/→|⟶/g, ' -> ').replace(/↑/g, ' up ').replace(/↓/g, ' down ').replace(/⇌|⇋/g, ' <=> ')
    .replace(/[αβγδεθλμπρστφωνη]/g, (c) => ` ${GREEK[c]} `)
    .replace(/\\(?:times|cdot)/g, ' x ')
    .replace(/\\(alpha|beta|gamma|delta|epsilon|theta|lambda|mu|pi|rho|sigma|tau|phi|omega|nu|eta)\b/g, ' $1 ')
    .replace(/\\ce\{|\\(?:text|mathrm|operatorname)\{/g, ' ')
    .replace(/\\[a-z]+/g, ' ')
    .replace(/[{}$]/g, ' ');
}
