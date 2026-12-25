// Formula sheets and data booklets (B6), written by us as plain lists of standard physical constants and
// textbook formulae. They are not copies of Cambridge's booklets: our own wording, grouping and order.
// Loaded only when a student opens the Tools sheet.

const PHYSICS_DATA = [
  { title: 'Constants', rows: [
    'Speed of light in a vacuum: $c = 3.00 \\times 10^{8}\\ \\text{m s}^{-1}$',
    'Charge of one electron: $e = 1.60 \\times 10^{-19}\\ \\text{C}$ (the electron carries $-e$)',
    'Planck constant: $h = 6.63 \\times 10^{-34}\\ \\text{J s}$',
    'Avogadro constant: $N_A = 6.02 \\times 10^{23}\\ \\text{mol}^{-1}$',
    'Molar gas constant: $R = 8.31\\ \\text{J K}^{-1}\\text{mol}^{-1}$',
    'Boltzmann constant: $k = 1.38 \\times 10^{-23}\\ \\text{J K}^{-1}$',
    'Gravitational constant: $G = 6.67 \\times 10^{-11}\\ \\text{N m}^2\\text{kg}^{-2}$',
    'Permittivity of free space: $\\varepsilon_0 = 8.85 \\times 10^{-12}\\ \\text{F m}^{-1}$, so $\\frac{1}{4\\pi\\varepsilon_0} = 8.99 \\times 10^{9}\\ \\text{m F}^{-1}$',
    'Unified atomic mass unit: $1\\ \\text{u} = 1.66 \\times 10^{-27}\\ \\text{kg}$',
    'Mass of an electron: $m_e = 9.11 \\times 10^{-31}\\ \\text{kg}$',
    'Mass of a proton: $m_p = 1.67 \\times 10^{-27}\\ \\text{kg}$',
    'Free fall near the Earth: $g = 9.81\\ \\text{m s}^{-2}$',
    'Stefan-Boltzmann constant: $\\sigma = 5.67 \\times 10^{-8}\\ \\text{W m}^{-2}\\text{K}^{-4}$',
  ] },
  { title: 'Prefixes', rows: [
    'pico $10^{-12}$ · nano $10^{-9}$ · micro $10^{-6}$ · milli $10^{-3}$ · centi $10^{-2}$',
    'kilo $10^{3}$ · mega $10^{6}$ · giga $10^{9}$ · tera $10^{12}$',
  ] },
];

const PHYSICS_FORMULAE = [
  { title: 'Motion', rows: [
    '$v = u + at$', '$s = ut + \\tfrac{1}{2}at^2$', '$v^2 = u^2 + 2as$', '$s = \\tfrac{1}{2}(u + v)t$',
    'Momentum $p = mv$, force $F = \\frac{\\Delta p}{\\Delta t}$',
    'Work $W = Fs\\cos\\theta$, power $P = \\frac{W}{t} = Fv$',
    'Kinetic energy $E_k = \\tfrac{1}{2}mv^2$, change in potential energy $\\Delta E_p = mg\\Delta h$',
  ] },
  { title: 'Materials and waves', rows: [
    'Density $\\rho = \\frac{m}{V}$, pressure $p = \\frac{F}{A}$, fluid pressure $\\Delta p = \\rho g \\Delta h$',
    'Hooke\'s law $F = kx$, elastic energy $E = \\tfrac{1}{2}Fx = \\tfrac{1}{2}kx^2$',
    'Stress $= \\frac{F}{A}$, strain $= \\frac{\\Delta L}{L}$, Young modulus $E = \\frac{\\text{stress}}{\\text{strain}}$',
    'Wave speed $v = f\\lambda$, period $T = \\frac{1}{f}$',
    'Doppler: $f_o = \\frac{f_s v}{v \\pm v_s}$',
    'Double slit $\\lambda = \\frac{ax}{D}$, grating $d\\sin\\theta = n\\lambda$',
    'Intensity is proportional to amplitude squared',
  ] },
  { title: 'Electricity', rows: [
    '$I = \\frac{\\Delta Q}{\\Delta t}$, $I = Anvq$', '$V = IR$, $P = VI = I^2R = \\frac{V^2}{R}$',
    'Resistivity $R = \\frac{\\rho L}{A}$', 'Series $R = R_1 + R_2 + \\dots$, parallel $\\frac{1}{R} = \\frac{1}{R_1} + \\frac{1}{R_2} + \\dots$',
    'e.m.f. $E = V + Ir$', 'Potential divider $V_{out} = \\frac{R_2}{R_1 + R_2}V_{in}$',
  ] },
  { title: 'A Level: fields, thermal and circular motion', rows: [
    'Angular speed $\\omega = \\frac{2\\pi}{T}$, $v = r\\omega$, centripetal $a = \\frac{v^2}{r} = r\\omega^2$',
    'Gravity $F = \\frac{GMm}{r^2}$, $g = \\frac{GM}{r^2}$, potential $\\phi = -\\frac{GM}{r}$',
    'Electric $F = \\frac{Qq}{4\\pi\\varepsilon_0 r^2}$, $E = \\frac{V}{d}$, potential $V = \\frac{Q}{4\\pi\\varepsilon_0 r}$',
    'Capacitance $C = \\frac{Q}{V}$, energy $W = \\tfrac{1}{2}QV$, discharge $x = x_0 e^{-t/RC}$',
    'Ideal gas $pV = nRT = NkT$, $pV = \\tfrac{1}{3}Nm\\langle c^2 \\rangle$, mean kinetic energy $\\tfrac{3}{2}kT$',
    'Heating $E = mc\\Delta\\theta$, melting or boiling $E = mL$, first law $\\Delta U = q + W$',
    'Simple harmonic motion $a = -\\omega^2 x$, $x = x_0\\sin\\omega t$, $v = \\pm\\omega\\sqrt{x_0^2 - x^2}$',
    'Magnetic force $F = BIL\\sin\\theta$, $F = BQv\\sin\\theta$, Hall voltage $V_H = \\frac{BI}{ntq}$',
    'Photon energy $E = hf$, photoelectric $hf = \\Phi + \\tfrac{1}{2}mv_{max}^2$, de Broglie $\\lambda = \\frac{h}{p}$',
    'Decay $A = \\lambda N$, $x = x_0 e^{-\\lambda t}$, half-life $t_{1/2} = \\frac{0.693}{\\lambda}$',
    'Attenuation $I = I_0 e^{-\\mu x}$, Hubble $v \\approx H_0 d$, Wien $\\lambda_{max} \\propto \\frac{1}{T}$, $L = 4\\pi\\sigma r^2T^4$',
  ] },
];

const CHEMISTRY_DATA = [
  { title: 'Constants', rows: [
    'Avogadro constant: $L = 6.02 \\times 10^{23}\\ \\text{mol}^{-1}$',
    'Faraday constant: $F = 9.65 \\times 10^{4}\\ \\text{C mol}^{-1}$',
    'Molar gas constant: $R = 8.31\\ \\text{J K}^{-1}\\text{mol}^{-1}$',
    'Molar volume of a gas at room conditions: $24.0\\ \\text{dm}^3\\text{mol}^{-1}$ (at s.t.p. $22.4\\ \\text{dm}^3\\text{mol}^{-1}$)',
    'Ionic product of water at 298 K: $K_w = 1.00 \\times 10^{-14}\\ \\text{mol}^2\\text{dm}^{-6}$',
    'Specific heat capacity of water: $4.18\\ \\text{kJ kg}^{-1}\\text{K}^{-1}$ ($4.18\\ \\text{J g}^{-1}\\text{K}^{-1}$)',
    'Charge of one electron: $e = 1.60 \\times 10^{-19}\\ \\text{C}$',
  ] },
  { title: 'Relative atomic masses (common elements)', rows: [
    'H 1.0 · He 4.0 · Li 6.9 · C 12.0 · N 14.0 · O 16.0 · F 19.0 · Ne 20.2',
    'Na 23.0 · Mg 24.3 · Al 27.0 · Si 28.1 · P 31.0 · S 32.1 · Cl 35.5 · Ar 39.9',
    'K 39.1 · Ca 40.1 · Cr 52.0 · Mn 54.9 · Fe 55.8 · Co 58.9 · Ni 58.7 · Cu 63.5 · Zn 65.4',
    'Br 79.9 · Ag 107.9 · Sn 118.7 · I 126.9 · Ba 137.3 · Pb 207.2',
  ] },
  { title: 'Useful relationships', rows: [
    'Amount $n = \\frac{m}{M}$, concentration $c = \\frac{n}{V}$, gas $pV = nRT$',
    'Energy change $q = mc\\Delta T$, $\\Delta H = -\\frac{q}{n}$',
    '$\\Delta G = \\Delta H - T\\Delta S$, $\\Delta G^\\ominus = -nFE^\\ominus_{cell}$',
    '$\\text{pH} = -\\log[\\text{H}^+]$, $K_a = \\frac{[\\text{H}^+][\\text{A}^-]}{[\\text{HA}]}$, $\\text{p}K_a = -\\log K_a$',
    'Charge $Q = It$, moles of electrons $= \\frac{Q}{F}$',
    'Nernst (298 K): $E = E^\\ominus + \\frac{0.059}{z}\\log\\frac{[\\text{oxidised}]}{[\\text{reduced}]}$',
    'Half-life of a first order reaction $t_{1/2} = \\frac{0.693}{k}$',
  ] },
];

const MATHS_A = [
  { title: 'Algebra', rows: [
    'Quadratic $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$, discriminant $b^2 - 4ac$',
    'Arithmetic series $u_n = a + (n-1)d$, $S_n = \\tfrac{1}{2}n(2a + (n-1)d)$',
    'Geometric series $u_n = ar^{n-1}$, $S_n = \\frac{a(1 - r^n)}{1 - r}$, $S_\\infty = \\frac{a}{1 - r}$ for $|r| < 1$',
    'Binomial $(a + b)^n = a^n + \\binom{n}{1}a^{n-1}b + \\binom{n}{2}a^{n-2}b^2 + \\dots + b^n$',
    '$(1 + x)^n = 1 + nx + \\frac{n(n-1)}{2!}x^2 + \\dots$ for $|x| < 1$',
    'Logs: $\\log ab = \\log a + \\log b$, $\\log a^k = k\\log a$, $\\log_a b = \\frac{\\ln b}{\\ln a}$',
  ] },
  { title: 'Trigonometry', rows: [
    '$\\tan\\theta = \\frac{\\sin\\theta}{\\cos\\theta}$, $\\sin^2\\theta + \\cos^2\\theta = 1$, $1 + \\tan^2\\theta = \\sec^2\\theta$',
    '$\\sin(A \\pm B) = \\sin A\\cos B \\pm \\cos A\\sin B$',
    '$\\cos(A \\pm B) = \\cos A\\cos B \\mp \\sin A\\sin B$',
    '$\\sin 2A = 2\\sin A\\cos A$, $\\cos 2A = \\cos^2A - \\sin^2A = 2\\cos^2A - 1 = 1 - 2\\sin^2A$',
    'Arc length $s = r\\theta$, sector area $\\tfrac{1}{2}r^2\\theta$ ($\\theta$ in radians)',
  ] },
  { title: 'Calculus', rows: [
    '$\\frac{d}{dx}x^n = nx^{n-1}$, $\\int x^n\\,dx = \\frac{x^{n+1}}{n+1} + c$ ($n \\ne -1$)',
    '$\\frac{d}{dx}e^{kx} = ke^{kx}$, $\\frac{d}{dx}\\ln x = \\frac{1}{x}$, $\\int \\frac{1}{x}\\,dx = \\ln|x| + c$',
    '$\\frac{d}{dx}\\sin x = \\cos x$, $\\frac{d}{dx}\\cos x = -\\sin x$, $\\frac{d}{dx}\\tan x = \\sec^2 x$',
    'Product $\\frac{d}{dx}(uv) = u\\frac{dv}{dx} + v\\frac{du}{dx}$, quotient $\\frac{d}{dx}\\frac{u}{v} = \\frac{v\\frac{du}{dx} - u\\frac{dv}{dx}}{v^2}$',
    'By parts $\\int u\\frac{dv}{dx}dx = uv - \\int v\\frac{du}{dx}dx$',
    'Volume of revolution $V = \\pi\\int y^2\\,dx$',
    'Newton-Raphson $x_{n+1} = x_n - \\frac{f(x_n)}{f\'(x_n)}$',
  ] },
  { title: 'Mechanics', rows: [
    '$v = u + at$, $s = ut + \\tfrac{1}{2}at^2$, $v^2 = u^2 + 2as$, $s = \\tfrac{1}{2}(u + v)t$',
    '$F = ma$, friction $F \\le \\mu R$, weight $W = mg$ (use $g = 10\\ \\text{m s}^{-2}$ unless told otherwise)',
    'Work $= Fd\\cos\\theta$, kinetic energy $\\tfrac{1}{2}mv^2$, potential energy $mgh$, power $P = Fv$',
  ] },
  { title: 'Probability and statistics', rows: [
    'Mean $\\bar{x} = \\frac{\\Sigma x}{n}$, variance $\\frac{\\Sigma x^2}{n} - \\bar{x}^2$',
    '$P(A \\cup B) = P(A) + P(B) - P(A \\cap B)$, $P(A|B) = \\frac{P(A \\cap B)}{P(B)}$',
    'Binomial $P(X = r) = \\binom{n}{r}p^r(1-p)^{n-r}$, mean $np$, variance $np(1-p)$',
    'Geometric $P(X = r) = (1-p)^{r-1}p$, mean $\\frac{1}{p}$',
    'Normal: $Z = \\frac{X - \\mu}{\\sigma}$. The calculator\'s Phi(z) gives $P(Z < z)$',
    'Arrangements: $n!$, $^nP_r = \\frac{n!}{(n-r)!}$, $^nC_r = \\frac{n!}{r!(n-r)!}$',
  ] },
];

const MATHS_O = [
  { title: 'Shapes', rows: [
    'Triangle area $\\tfrac{1}{2}bh = \\tfrac{1}{2}ab\\sin C$, trapezium $\\tfrac{1}{2}(a + b)h$',
    'Circle circumference $2\\pi r$, area $\\pi r^2$; arc $\\frac{\\theta}{360} \\times 2\\pi r$, sector $\\frac{\\theta}{360} \\times \\pi r^2$',
    'Cylinder volume $\\pi r^2h$, curved surface $2\\pi rh$',
    'Cone volume $\\tfrac{1}{3}\\pi r^2h$, curved surface $\\pi rl$',
    'Sphere volume $\\tfrac{4}{3}\\pi r^3$, surface $4\\pi r^2$; pyramid volume $\\tfrac{1}{3} \\times \\text{base area} \\times h$',
  ] },
  { title: 'Algebra and graphs', rows: [
    'Quadratic $x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$',
    'Gradient $m = \\frac{y_2 - y_1}{x_2 - x_1}$, line $y = mx + c$, midpoint $\\left(\\frac{x_1 + x_2}{2}, \\frac{y_1 + y_2}{2}\\right)$',
    'Distance between points $\\sqrt{(x_2 - x_1)^2 + (y_2 - y_1)^2}$',
    'Indices $a^m \\times a^n = a^{m+n}$, $(a^m)^n = a^{mn}$, $a^{-n} = \\frac{1}{a^n}$, $a^{1/n} = \\sqrt[n]{a}$',
  ] },
  { title: 'Trigonometry', rows: [
    'SOH CAH TOA: $\\sin\\theta = \\frac{\\text{opp}}{\\text{hyp}}$, $\\cos\\theta = \\frac{\\text{adj}}{\\text{hyp}}$, $\\tan\\theta = \\frac{\\text{opp}}{\\text{adj}}$',
    'Pythagoras $a^2 + b^2 = c^2$',
    'Sine rule $\\frac{a}{\\sin A} = \\frac{b}{\\sin B} = \\frac{c}{\\sin C}$',
    'Cosine rule $a^2 = b^2 + c^2 - 2bc\\cos A$',
  ] },
  { title: 'Money and statistics', rows: [
    'Simple interest $I = \\frac{PRT}{100}$, compound amount $A = P\\left(1 + \\frac{r}{100}\\right)^n$',
    'Percentage change $= \\frac{\\text{change}}{\\text{original}} \\times 100$',
    'Mean $= \\frac{\\Sigma fx}{\\Sigma f}$; speed $= \\frac{\\text{distance}}{\\text{time}}$',
  ] },
];

export const SHEETS = {
  '9702': { formula: PHYSICS_FORMULAE, data: PHYSICS_DATA },
  '9701': { formula: null, data: CHEMISTRY_DATA },
  '9709': { formula: MATHS_A, data: null },
  '4024': { formula: MATHS_O, data: null },
};
