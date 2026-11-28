# TennisVR Physics Reference (implementation-ready)

Units: SI (m, kg, s, rad). +x = toward the far baseline, +y = up. "Topspin" = the top of the ball moves along the direction of travel.
Compiled 2026-11-28.

**How this was checked.** WebSearch worked. WebFetch was blocked: twu.tennis-warehouse.com, arxiv.org and physics.illinois.edu would not resolve in this sandbox. So "verified" means the number appeared in a search-engine extract of the cited page or paper. No full text was read.
Each number carries one or more tags:
- **[V]** the number appeared in a search extract of the cited source.
- **[MEM]** from memory, unverified.
- **[MODEL]** computed by my own integrator with the RECOMMENDED constants below, at `scratchpad/sim/vec.py` and `scratchpad/sim/traj.py` in the same scratchpad.
- **REC** marks the value to code.

## Source keys
| Key | Citation / URL |
|---|---|
| ITF-R | ITF Rules of Tennis, Rule 1, Appendix I (ball), Appendix IV (court). https://www.itftennis.com/en/about-us/governance/rules-and-regulations/ |
| ITF-BAT | ITF ball approval tests. https://m.itftennis.com/media/2100/balls-ball-approval-tests.pdf |
| ITF-CPR | ITF classified surfaces. https://www.itftennis.com/en/about-us/tennis-tech/classified-surfaces/ |
| CS21 | Ebdon et al. 2021, Crop Science (CPR formula, constants). https://acsess.onlinelibrary.wiley.com/doi/full/10.1002/csc2.20277 |
| TTL | Court-pace explainer. https://tennistensionlab.com/en/journal/court-pace-surface-bounce-and-playing-time |
| CL14 | Cross & Lindsey 2014, "Measurements of drag and lift on tennis balls in flight", Sports Eng 17:89. https://link.springer.com/article/10.1007/s12283-013-0144-9 |
| TWU-A | Cross/Lindsey, "Tennis ball trajectories" (table of wind-tunnel studies). https://twu.tennis-warehouse.com/learning_center/aerodynamics2.php |
| ME08 | Mehta & Pallis, review of tennis ball aerodynamics, Sports Technology 2008. https://onlinelibrary.wiley.com/doi/full/10.1002/jst.11 |
| ST88 | Stepanek 1988, Am. J. Phys. 56, 138, "The aerodynamics of tennis balls – the topspin lob". Constants as reproduced in: https://fse.studenttheses.ub.rug.nl/16434/1/Bsc_appliedMath_2017_Scholte_SIO.pdf |
| CR-T | Cross, "Ball Trajectories" ch. 42. https://www.physics.usyd.edu.au/~cross/TRAJECTORIES/42.%20Ball%20Trajectories.pdf |
| PT08 | Cross 2008, Physics Today 61(9):84, "Tennis physics, anyone?". https://physicstoday.aip.org/quick-study/tennis-physics-anyone |
| CR02 | Cross 2002, Am. J. Phys. 70, 1093, "Grip-slip behavior of a bouncing ball" |
| JH08 | James & Haake 2008, "The spin decay of sports balls in flight". https://shura.shu.ac.uk/2132 |
| NA | Nathan, golf/baseball spindown (form of the torque model). https://baseball.physics.illinois.edu/spindown-rev1.pdf |
| TWU-C | Cross, free vs hand-held racket ACOR. https://twu.tennis-warehouse.com/learning_center/freehandheld.php |
| ITF-S | ITF rackets and strings spin research. https://m.itftennis.com/media/2283/rackets-and-strings-research.pdf |
| TWU-L | Impact location vs spin. https://twu.tennis-warehouse.com/learning_center/location.php |
| SRE13 | Sakurai, Reid & Elliott 2013, Sports Biomech 12(1), serve spin rate and axis. DOI 10.1080/14763141.2012.671355 |
| ATP | ATP/TDI "Beyond the numbers". https://www.atptour.com/en/news/sinner-2024-insights , https://www.atptour.com/en/news/beyond-the-numbers |
| ML15 | Rioult et al., Hawk-Eye serve data, MLSA 2015. https://dtai.cs.kuleuven.be/events/MLSA15/papers/mlsa15_submission_15.pdf |
| YAN | Yandell, "Ball speed in pro tennis". https://old.tennisplayer.net/members/mystheavyball/john_yandell/ball_speed_pro_tennis/ball_speed_pro_tennis_page1.html |
| SOG18 | ITF State of the Game 2018 (returnability vs post-bounce speed). https://m.itftennis.com/media/2239/2018-itf-state-of-the-game-report.pdf |

---
## 1. Ball

| Quantity | Value | REC | Tag |
|---|---|---|---|
| Mass m | 56.0–59.4 g | **0.0577 kg** | ITF-R, ITF-BAT [V] |
| Diameter (Type 1 and Type 2) | 6.54–6.86 cm (Type 3, high altitude: 7.00–7.30 cm) | **D = 0.067 m, R = 0.0335 m** | ITF-R [V for Type 2; MEM for Type 3] |
| Cross-section A = πR² | | **3.526e-3 m²** | – |
| Moment of inertia I = α m R² | Thin shell: 2/3. Rubber shell about 3.2 mm thick plus felt: α ≈ 0.55–0.61. Cross uses ≈ 0.55. | **α = 0.55 → I ≈ 3.56e-5 kg·m²** | [MEM] (Cross 1999, Sports Eng 2:23, "Dynamic properties of tennis balls"; not retrieved) |
| ITF rebound test | Dropped from 254 cm (100 in) onto concrete at 20 °C. Must rebound 135–147 cm. | – | ITF-BAT [V] |
| COR implied by the drop test | e = √(h_r/h_d) = √(1.35/2.54) to √(1.47/2.54) = **0.729–0.761** at v_impact = √(2g·2.54) = 7.06 m/s | **0.745 at 7 m/s, normal impact** | derived from [V] |
| Forward deformation (Type 2) | 0.56–0.74 cm under an 80.07 N (18 lbf) load. Type 1: 0.50–0.60 cm. | – | [V] (ITF-BAT, mecmesin) |
| Return deformation (Type 2) | about 0.74–1.08 cm (measured after squashing by 2.54 cm) | – | [MEM] |
| Ball stiffness for impact models | k ≈ 80 N / 0.0065 m ≈ 12–15 kN/m quasi-static. It is higher dynamically. | 20 kN/m if a spring model is needed | derived [MEM] |
| Contact time on a rigid surface | 4–5 ms | 4.5 ms | [MEM] (Cross 1999) |
| Normal COR vs impact speed (rigid surface) | Falls as speed rises: about 0.75 at 7 m/s, about 0.65–0.70 at 20 m/s, about 0.55–0.6 at 30+ m/s | `e_n(v) = clamp(0.80 − 0.0075·v, 0.55, 0.80)` | [MEM] (shape from Cross 1999; constants are my fit) |

---
## 2. Aerodynamics

Forces, with v = |v| (add wind by using v_rel = v − v_wind):
- F_D = −½ ρ A C_D v **v**
- F_M = ½ ρ A C_L v² (**ω̂** × **v̂**), Magnus/lift
- Spin parameter S = Rω/v (also written v_spin/v, with v_spin = Rω)

| Quantity | Value / formula | REC | Tag |
|---|---|---|---|
| Air density | 1.225 (ISA 15 °C), 1.204 (20 °C), sea level | **ρ = 1.21 kg/m³** | standard atmosphere |
| C_D, flight measurement | 0.507 ± 0.024, independent of speed (15–30 m/s) and spin (up to 2500 rpm), new balls | – | CL14 [V] |
| C_D, wind tunnels | 0.55–0.65 (Goodwill/Haake, Mehta), 0.51 (Stepanek, drop test) | – | TWU-A, ME08 [V] |
| C_D to code | 0.55 reproduces Cross's published trajectory tables within about 1% (§7) | **C_D = 0.55** (new ball). Used/worn ball: 0.52. Fluffed, high-nap ball: 0.58–0.60. | [MODEL] + [MEM] for the wear trend |
| C_D, Stepanek fit (spin-dependent) | C_D = 0.508 + [1/(22.503 + 4.196 (v/v_spin)^2.5)]^0.4 | optional | ST88 [V for the 0.508/22.503/4.196 structure via Scholte; exponents 2.5 and 0.4 also in an AAU thesis] |
| C_L, Stepanek | C_L = 1/(2.022 + 0.981 (v/v_spin)) | optional | ST88. These exact constants did NOT appear in any search extract: **unverified [MEM]**. The form is the standard one. |
| C_L, Cross/Lindsey | **C_L = 1/(2 + v/v_spin) = S/(2S + 1)** | **REC**. Cap at 0.35 for S > 1.5. | CR-T/TWU-A [MEM for the form]. Measured C_L in flight: 0.1–0.3 for S = 0.14–0.53 (CL14 [V]). Stepanek range: C_L 0.075–0.275 for S 0.05–0.6 (ME08 [V]). |
| Check values (REC formula) | S = 0.1 → 0.083; 0.2 → 0.143; 0.3 → 0.188; 0.5 → 0.25; 1.0 → 0.333 | – | – |
| C_L at zero spin | CL14 saw "significant lift even at very low spin" (seam/felt asymmetry) | Ignore (0). Optionally add ±0.02 random lift per shot for "knuckle" realism. | CL14 [V] |
| Drag crisis | None in the game's speed range (felt keeps Re behaviour flat) | – | ME08 [MEM] |

**Spin decay in flight.** JH08 found dω/dt ∝ ω·v [V]. The torque form is I dω/dt = −R ρ A C_M v² with C_M = c·S (NA [V]; golf has c ≈ 0.012). For a tennis ball this gives:
- dω/dt = −k·v·ω, with k = ρ A c /(α m)
- **REC k = 0.0067 m⁻¹** (c ≈ 0.05, felt). This gives a time constant τ = 1/(k v) ≈ 5 s at 30 m/s and ≈ 10 s at 15 m/s, so a 1 s rally flight loses about 15% of its spin. **[MEM/estimate; no tennis-specific coefficient found]**
- Effect on landing point: < 0.3 m for rally shots ([MODEL]). Code it, but it is not critical.

Per-step integration (semi-implicit Euler or RK4 at ≥ 240 Hz; 1 ms substeps recommended):
```
v_rel = v - wind; s = |v_rel|; k = 0.5*rho*A/m
a = g_vec - k*CD*s*v_rel + k*CL(S)*s*s * normalize(cross(omega, v_rel))
omega *= exp(-0.0067*s*dt)
```

---
## 3. Court bounce (Cross grip–slip model; CR02, PT08)

**Definitions.** n̂ = surface normal (up). v_n = v·n̂ < 0 on arrival. v_t = tangential velocity.
- Contact-point velocity: **v_c = v_t + ω × (−R n̂)**. In 2D: v_c = v_x − Rω, with topspin ω > 0.
- Normal: v_n2 = −e_y v_n1.
- Friction impulse per unit mass if the ball slides the whole time: J_slide = μ(1+e_y)|v_n1|.
- Impulse needed to reach the grip end state: J_grip = α(1+e_x)|v_c1|/(1+α).
- e_x is the tangential COR at the contact point (e_x = −v_c2/v_c1). e_x = 0 means the ball leaves rolling; e_x > 0 means it leaves over-spinning ("bite"). Cross reports that a gripping tennis ball leaves with Rω₂ > v_x2, because the bottom is still sliding backward as it leaves (PT08 [V]).

```
if J_slide < J_grip:            # SLIDES through the bounce (low angle / low mu)
    v_t2 = v_t1 - J_slide * normalize(v_c1)
    omega2 = omega1 + (J_slide/(alpha*R)) * cross(n, normalize(v_c1))
else:                           # GRIPS / bites (steep angle / high mu)
    v_t2 = v_t1 - (alpha*(1+e_x)/(1+alpha)) * v_c1
    omega2 = omega1 + ((1+e_x)/((1+alpha)*R)) * cross(n, v_c1)
v_n2 = -e_y * v_n1
```
- Angular-momentum check, 2D grip case: v_x2 = [(v_x1 + αRω1) − α e_x v_c1]/(1+α) and Rω2 = [(v_x1 + αRω1) + e_x v_c1]/(1+α).
- Critical angle (no spin arriving): tanθ_c = α(1+e_x)/[(1+α) μ (1+e_y)].
- With hard-court REC values: θ_c ≈ 20°. Cross: "below about 20° the ball rebounds while still sliding" (PT08 [V]). Clay: θ_c ≈ 16°. Grass: θ_c ≈ 20°.
- Incoming topspin lowers |v_c|, so the ball grips sooner: it is not slowed as much, and kicks forward. Backspin (slice) raises |v_c|, so the ball slides longer, skids low and loses more horizontal speed. This is the standard on-court behaviour.

**Surface data.**

| Surface | e_y (vertical COR) | μ (sliding) | Tag |
|---|---|---|---|
| Hard / concrete, Cross | ≈ 0.75 (near-normal, low speed) | — | PT08 [V] |
| Grass, Cross | 0.6–0.75 (grass length, soil) | 0.5–0.6 (Wimbledon) | PT08 [V] |
| Clay, Cross | ≈ 0.8–0.85 | up to 0.9 at low incidence angles | PT08 [V for μ]; e_y [MEM] |
| ITF mean over all surfaces (CPR test) | 0.81 | — | CS21 [V] |

**ITF Court Pace Rating** (CS21, TTL [V]):
- **CPR = 100(1 − μ) + 150(0.81 − e)**
- The CPR test: no-spin ball fired at about 30 m/s at 16° incidence ([MEM] for 30 m/s and 16°). μ = (v_x1 − v_x2)/(v_y1 + v_y2) and e = v_y2/v_y1, measured from the oblique bounce. That is why e is around 0.8, above the drop-test 0.75. Oblique impacts show a higher apparent e_y.
- Sensitivity: +0.01 μ → −1 CPR; +0.01 e → −1.5 CPR (TTL [V]).
- Categories (ITF-CPR, CS21 [V]): **1 Slow ≤ 29 | 2 Medium-slow 30–34 | 3 Medium 35–39 | 4 Medium-fast 40–44 | 5 Fast ≥ 45**.

Typical (μ, e) pairs, CPR-consistent ([MEM], built to fit the bands):

| Surface | μ, e | CPR |
|---|---|---|
| Clay (red) | 0.75–0.85, 0.82–0.86 | 15–29 |
| Acrylic hard, medium (US Open/AO style) | 0.55–0.62, 0.80–0.84 | 35–42 |
| Fast indoor acrylic / carpet | 0.50–0.55, 0.78–0.81 | 45–52 |
| Grass | 0.55–0.62, 0.76–0.80 | 40–50 |
| Artificial grass, sand-filled | 0.60–0.70, 0.75–0.80 | 30–40 |

**RECOMMENDED triples to code** (e_x is [MEM]; tune 0–0.2):

| Surface | e_y | μ | e_x | CPR | 30 m/s @ 16° no-spin test → out speed, angle, mode [MODEL] |
|---|---|---|---|---|---|
| **Hard (medium)** | **0.80** | **0.60** | **0.10** | 41.5 (Med-fast/Medium) | 21.0 m/s, 18.4°, slide, spin out 4630 rpm topspin |
| **Clay** | **0.83** | **0.75** | **0.10** (0.0 for heavy clay) | 22 (Slow) | 18.9 m/s, 21.3°, grip |
| **Grass** | **0.78** | **0.58** | **0.05** | 46.5 (Fast) | 21.3 m/s, 17.6°, slide |

**e_y vs vertical impact speed and incidence angle θ** (from the surface). Use e_y_eff = clamp(e_y_surface − 0.008·(|v_n1| − 8), e_y_surface − 0.12, e_y_surface + 0.03) − 0.06·sin⁴θ [MEM fit]. The sin⁴θ term reconciles the oblique CPR value (about 0.80) with the near-normal drop test (0.745). At θ = 90°, v = 7.06 on hard it gives 0.748, so the drop rebound is 1.42 m (inside the 1.35–1.47 m spec):
- Slow vertical drops (ball bounced before a serve, |v_n| ≈ 4–6 m/s) get about 0.75–0.78 on hard. That matches the drop test (0.745 at 7 m/s) to within 0.02.
- Kick serves (|v_n| ≈ 9–11 m/s) get 0.77–0.79.
- Smash bounces (|v_n| > 15 m/s) drop toward 0.70.
- The large high-speed loss is real but secondary. Cross 1999 shows COR falling with normal speed ([MEM]).

**Lines.** Painted lines are slightly smoother (lower μ, about −0.05 to −0.1), and the ball skids a little more. Clay lines are tapes that can produce erratic skids. These effects are [MEM] and optional. A ball touching any part of a line is IN (ITF-R).

**Bounce sanity data.**
- After a bounce the ball typically leaves near rolling (3000–6500 rpm topspin), whatever spin it arrived with. Incoming backspin is usually reversed. [MODEL, consistent with PT08]
- Hard-court speed retention: serves at 12–15° incidence keep about 70–76% of their speed through the bounce. Rally topspin at about 17° keeps about 75%. Slice keeps about 73% and leaves lower. Lobs at about 40° keep about 88% of speed but redirect. [MODEL]
- Hawk-Eye example: a serve went from 46.5 to 31.9 m/s (ratio 0.69), probably launch to bounce (ML15 [V]).
- Yandell: the bounce costs "another ~25%" of the initial speed (YAN [V]).

---
## 4. Racket–ball impact

**Typical adult racket** ([MEM] unless tagged; Tennis Warehouse spec norms):

| Spec | Range | REC |
|---|---|---|
| Length L | 0.685 m (27 in); ITF max 0.7366 m | **0.685 m** |
| Strung mass M | 0.300–0.340 kg | **0.320 kg** |
| Balance point from butt | 0.315–0.335 m (strung, 2–6 pts head-light) | **0.325 m** |
| Swingweight about an axis 10 cm from the butt | 310–340 kg·cm² (pro 340–370) | **320 kg·cm² = 0.0320 kg·m²** |
| I_cm (recoil weight) = SW − M(b − 0.10)² | 150–170 kg·cm² | **0.0158 kg·m²** |
| Twistweight (about the long axis) | 13–16 kg·cm² | **0.00145 kg·m²** |
| Head size | 100 in² = 645 cm². String-bed ellipse inner ≈ 0.325 m long × 0.250 m wide. Outer frame ≈ 0.34 × 0.265 m. | inner semi-axes a = 0.1625, b = 0.125 m |
| Geometric string-bed centre | about 0.165 m from the tip, i.e. 0.52 m from the butt | 0.52 m |
| Beam (frame depth) | 21–27 mm; frame face width about 12–15 mm | 23 mm |

**Effective mass and ACOR.** Brody/Cross rigid free-body model:
- Impact point offset b along the long axis from the CM, offset x across.
- **1/M_e = 1/M + b²/I_cm + x²/I_twist**
- **e_A = (e_bs − m/M_e)/(1 + m/M_e)**, where e_bs is the ball–string-bed COR for a clamped (infinitely massive) head.
- **REC e_bs = 0.85** at the centre, 0.80 near the frame rim [MEM]. (Ball on strings beats ball on floor because the strings store energy with little loss.)
- Check with the REC racket at the string centre (b = 0.195, x = 0): M_e = 0.181 kg → **e_A = 0.40**. Toward the throat (b = 0.11): e_A ≈ 0.51. Near the tip (b = 0.29): e_A ≈ 0.21 (with e_bs = 0.80). 2 cm off-axis at the centre: e_A ≈ 0.39. At 6 cm off-axis it drops to about 0.3; e_bs also falls near the side frame. [MODEL]
- Measured ACOR map: about 0.5 at the centre of the throat area, about 0.4 at the centre of the string bed, about 0.1–0.2 at the tip and periphery (TWU-C [V]). The model above reproduces this. **Code the formula, not a lookup table.**
- A hand-held racket behaves almost like a free one during the 4–5 ms impact (TWU-C [V]; Cross). Do not add the arm's mass.

**Outgoing ball, normal component** (ground frame, components along the string normal n̂, ball moving toward the racket):
- **v_out,n = e_A·v_in,n + (1 + e_A)·V_racket,n** (magnitudes, with v_in measured toward the racket)
- V_racket,n is the racket's normal velocity at the impact point, including rotation: V = V_cm + ω_r × r.
- Racket recoil: ΔV_racket at the impact point = (m/M_e)(1+e_bs)·u_n/(1+m/M_e). Apply it to the racket's angular and linear velocity if the racket is simulated. In VR the controller drives the racket, so ignore it.
- Examples:
  - Serve: v_in ≈ 0 and V_n ≈ 39 m/s, with e_A = 0.42 → 55 m/s (198 km/h).
  - Pro forehand: v_in = 20 m/s and V_n = 18 m/s → 33 m/s.

**Tangential component and spin.**
- Treat the strings as an infinitely massive surface in the racket's frame.
- Apply the §3 grip–slip model with: u = v_ball − V_racket(point); normal COR e_bs (or use e_A for the normal and the grip model for tangential only); **μ_s (ball–string sliding friction) ≈ 0.40** (0.3 for poly with snapback, 0.45 for multifilament) [MEM]; **e_T ≈ 0.15** (range 0–0.35; polyester strings that slide and snap back give higher values) [MEM, Cross string-movement studies]; α = 0.55.
- Rule of thumb in the grip regime (S = 0 arriving): **ω_out ≈ (1 + e_T)·u_t /((1+α)R)**, where u_t is the tangential speed of the ball relative to the strings (racket upward brush speed plus the face-tilt component of the incoming ball).
  - Example: u_t = 10 m/s, e_T = 0.15 → ω = 221 rad/s = **2120 rpm**.
  - u_t = 14 m/s → about 3000 rpm.
  - So pro forehands (about 2700 rpm average) need an upward brush of about 12–13 m/s at contact [derived].
- Incoming spin: the model handles it through v_c = u_t − Rω₁ (relative to the face). Incoming topspin on a ball arriving at the face arrives as "backspin relative to the strings", and the strings reverse it. ITF rig: balls fired at 25 m/s with 0–4000 rpm backspin rebound with topspin of about 1100–1900 rpm depending on string (ITF-S [V]). Net effect: incoming spin changes outgoing spin by roughly 10–20% of the incoming value [MEM].
- Impact below the long axis gives about 53% more topspin than above it (TWU-L [V]). This is a second-order effect; ignore it or add a ±25% modifier.

**String tension.** 10 lb (≈ 45 N) lower tension gives about +1–2% ball speed, about +0.5–1° higher launch, slightly longer dwell, and essentially no change in spin (TWU spin studies: pattern and tension "made no difference to spin" [V]). **Ignore it in the game**, or offer it as a cosmetic option.

**Dwell time on strings:** 4–5 ms (shorter at higher speed and tension) [MEM]. Strings alone do not change outgoing speed enough to matter. Use 4.5 ms only for any haptic pulse timing.

**Sweet spots**, measured from the butt for the REC racket ([MEM]; positions computed from the REC specs):

| Spot | Location | Notes |
|---|---|---|
| Max-ACOR / "power" spot | 0.40–0.46 m (toward the throat) | – |
| Vibration node (1st bending mode, about 100–150 Hz) | about 0.52–0.56 m | near the string-bed centre, slightly toward the tip |
| Centre of percussion (pivot 0.10 m from butt) | q = I_pivot/(M·d) = 0.032/(0.32 × 0.225) = 0.444 m from the pivot → **0.544 m from the butt** | – |

Gameplay: scale the haptic amplitude by the distance from 0.54 m and the off-axis distance.

**Frame/shank hits.**
- If the contact point is within the frame band (from the inner ellipse out to +12–15 mm), use the rim's rounded local normal.
- Use e_bs_frame ≈ 0.55–0.65 (the ball deforms against a stiff beam) [MEM], with e_A from the same M_e formula (low at the tip).
- Add a random ±10–25° deflection, because the beam's round cross-section makes the outcome very sensitive to position.
- Spin is mostly lost. Strong vibration.

---
## 5. Real shot data (ranges; REC = typical value for AI/serve machines)

| Shot | Pro ATP | Pro WTA | Good club (NTRP 4.0–4.5) | Tag |
|---|---|---|---|---|
| 1st serve speed | 180–220 km/h (50–61 m/s). Flat average 52.0 m/s horizontal = 187 km/h. Record 263 km/h. | 160–185 km/h; top about 210 | 130–160 km/h | SRE13 [V] (52.0 ± 2.9 m/s flat); rest [MEM] |
| Slice serve | 46.4 ± 3.4 m/s (167 km/h) | about 145–160 km/h | 120–140 | SRE13 [V] |
| Kick / 2nd serve | 40.8 ± 2.8 m/s (147 km/h); 2nd serves 140–170 | 125–145 | 100–125 | SRE13 [V]; [MEM] |
| Serve spin | flat 1220 ± 540 rpm; slice 2220 ± 330; kick 3210 ± 490 (from 127/232/336 rad/s). Hawk-Eye max 3500–4300 rpm. | about 10–20% less | flat ~800–1500; kick ~2000–2800 | SRE13, ML15 [V] |
| Serve spin axis | Elevation above horizontal (SRE13 convention): flat 65.6 ± 10°, slice 68.4 ± 7°, kick 54.5 ± 8°. No serve is pure top or side spin (YAN). Spin axis ⟂ velocity. | — | — | SRE13 [V] |
| Serve contact height | 2.6–3.0 m (≈ 1.5 × body height) | 2.4–2.7 m | 2.3–2.6 m | [MEM] |
| Serve launch angle | flat −3° to −7°; kick 0° to +5° | | | [MODEL] (§7: 55 m/s at 2.85 m needs −5.4°) |
| Serve speed through flight | at bounce ≈ 70% of launch; just after bounce ≈ 52–55%; at the receiver's baseline ≈ 45–50% | | | ML15 [V] (0.69 example); YAN [V]; [MODEL] (55 → 38.9 → 28.9 → 25.0 m/s) |
| Post-bounce serve speed & returnability | Above 110 km/h post-bounce, returnability < 50%; each +1 km/h ≈ −1% returnability | | | SOG18 [V] |
| Forehand speed / spin | Tour average 117–121 km/h (73–75 mph), 2708–2713 rpm. Top players 125–130 km/h, about 3000 rpm. Nadal ~3200 average, peak 4000–5000. Winners 150–180 km/h. | 100–115 km/h; ~1800–2300 rpm | 80–100 km/h; 1200–1800 rpm | ATP [V]; WTA [MEM] (WTA publishes no averages, per Fawcette [V]) |
| Backhand (topspin) | Tour average 106–109 km/h (66–68 mph), 1775–1977 rpm | 95–110 km/h; ~1500–1900 rpm | 70–90 km/h | ATP [V] |
| Slice backhand | 80–110 km/h; backspin 1000–2500 rpm (REC 1500) | similar | 60–80; 500–1200 | [MEM] |
| Rally net clearance | topspin 0.6–1.5 m over the tape (height 1.5–2.4 m); flat drives 0.2–0.5 m over | | 0.5–2 m | [MEM] |
| Rally landing depth | mean 2–4 m inside the baseline | | 5–8 m inside | [MEM] |
| Rally bounce height at/behind baseline | 1.0–1.6 m on hard (higher on clay); at the hitter's contact point about 0.9–1.3 m | | 0.8–1.2 | [MEM]; [MODEL] gives 0.7–1.1 for a 17° landing, see §7 |
| Time of flight, baseline to baseline | hit → bounce 0.75–1.1 s; hit → opponent contact 1.0–1.5 s | | 1.2–1.8 s | [MODEL] + [MEM] |
| Volley | 15–30 m/s out; backspin 300–1500 rpm | | 12–20 | [MEM] |
| Lob | 15–25 m/s, launch 25–55°, apex 4–12 m; topspin lob 2000–4000 rpm (Stepanek ST88 topic) | | | [MEM] |
| Drop shot | 8–15 m/s, launch 5–30°, backspin 1500–3000 rpm, apex 1.2–2.5 m | | | [MEM] |
| Racket speed at impact point | Serve 35–45 m/s normal component. Forehand normal component 18–25 m/s, upward brush 8–15 m/s, total 22–30 m/s. | | Forehand 14–20 m/s | derived from the §4 formulas + [MEM] |
| Groundstroke launch | topspin +5° to +12° (Cross window at 30 m/s with 1200 rpm: 5.5°–11.9°); flat +3° to +8°; slice +4° to +10° | | | CR-T [V] |
| Hawk-Eye spin accuracy | RMSE ≈ 550 rpm (Hawk-Eye native) | | | ML15-related thesis [V] |

---
## 6. Net (ITF-R [MEM]; well established)
- Height at the centre: **0.914 m** (3 ft), held by a centre strap (max width 5 cm, white).
- Height at the posts: **1.07 m** (3.5 ft) at the top of the cord.
- Post centres sit **0.914 m outside the doubles sidelines** (net length ≈ 12.80 m between post centres).
- Singles sticks: 1.07 m tall, centres 0.914 m outside the singles sidelines (used when a doubles net plays singles). Max 7.5 cm square or diameter. Posts max 15 cm.
- The cord/cable is max 0.8 cm in diameter. The band (tape) is 5–6.35 cm deep on each side, white.
- Net top profile between posts: model it as a catenary/parabola, y(z) = 0.914 + (1.07 − 0.914)·(z/6.40)² for |z| ≤ 6.40 m (posts).
- Net cord clip (heuristic; [MEM], no quantitative source found):
  - Model the tape top as a cylinder of radius ≈ 0.01 m, moving with a compliant top that sags 2–5 cm under impact.
  - On contact: normal COR 0.2–0.35, tangential friction μ ≈ 0.5, extra speed loss 30–60%.
  - Outcomes follow from geometry. A grazing top contact pops the ball up and loses speed, and it dribbles over or back. A contact below the ball's centre deflects it down into the net.
  - A slack cord absorbs much of the energy so the ball drops softly; a tight cord throws it higher (USPTO 8806952 [V], qualitative).
- Net body (mesh): treat it as nearly dead. Normal COR 0.05–0.15, tangential velocity damped about 80%. The ball falls almost vertically and rolls back toward the hitter's side. Spin is killed. [MEM]

---
## 7. Court (ITF-R [MEM]; standard) and test vectors

**Court dimensions.**
- Length **23.77 m** (78 ft). Doubles width **10.97 m** (36 ft). Singles width **8.23 m** (27 ft). Alleys 1.37 m.
- Net at 11.885 m from each baseline.
- Service line **6.40 m** (21 ft) from the net, so 5.485 m inside the baseline. The service boxes are 6.40 × 4.115 m.
- Centre service line: 5 cm wide. Centre mark: 10 cm long, 5 cm wide, inside the court on each baseline.
- Line widths: 2.5–5 cm (REC 5 cm for every line); baseline up to 10 cm (REC 5 cm). The court dimensions run to the OUTSIDE edges of the lines, and lines are part of the court.
- Run-off, recreational/club minimum: **6.40 m behind the baseline, 3.66 m at the sides** (total 36.57 × 18.29 m). Davis Cup/Billie Jean King Cup and pro events: **8.23 m behind, 4.57 m at the sides** (40.23 × 20.11 m) [MEM].
- Back fence 3.0–3.66 m high (10–12 ft). Indoor overhead clearance ≥ 9 m over the net (≥ 11.5 m for pro) [MEM].

**Validated test vectors**, published by Cross, from CR-T [V]. All start at x = 0 (baseline), height 1.0 m, speed 30 m/s, aimed down the court. The net is at x = 11.887 m and 0.914 m high. Values are from the search extract of the chapter. "Topspin" = 20 rev/s = 1200 rpm. The model used REC C_D = 0.55, REC C_L, ρ = 1.21, R = 0.0335, m = 0.0577 kg, and no spin decay.

| # | Launch | Spin | Published result (CR-T) | REC model result [MODEL] | Tolerance |
|---|---|---|---|---|---|
| T1 | 0° | none, **vacuum** | bounce t = 0.452 s, x = 13.56 m | 0.451 s, 13.55 m | 0.5% |
| T2 | 0° | none, air | t = 0.470 s, x = 12.46 m | 0.470 s, 12.41 m | 1% |
| T3 | 0° | 1200 rpm topspin | t = 0.410 s, x = 10.85 m | 0.405 s, 10.84 m | 1.5% |
| T4 | +4.0° | none | just clears the net (min angle) | net height 0.92 m | ±0.03 m |
| T5 | +8.1° | none | lands on the far baseline (23.77 m) | 23.51 m (Stepanek coefficients: 23.93) | ±0.4 m |
| T6 | +5.5° | 1200 rpm topspin | just clears the net | net height 0.90–0.92 m | ±0.03 m |
| T7 | +11.9° | 1200 rpm topspin | lands on the baseline | 23.6–24.1 m | ±0.5 m |
| T8 | — | — | usable angle window: 4.1° without spin, 6.4° with topspin | consistent | — |

**Model-derived vectors**, regression tests for the full REC pipeline: flight, then bounce on hard (e_y 0.80, μ 0.60, e_x 0.10), with spin decay k = 0.0067. These are not published data; they are self-consistency checks that also fall inside the §5 real-data ranges.
- "base h" = height, time after bounce and speed at the far baseline (x = 23.77).
- Positive spin = topspin, negative = backspin.

| # | Shot | x0, h0 | v0, angle, spin | Lands x, flight t, apex, net h | At bounce v, angle | After bounce v, angle, rpm, mode | base h / t / v |
|---|---|---|---|---|---|---|---|
| M1 | Pro FH topspin | 0, 1.0 | 33 m/s, +9.0°, +2500 | 21.0, 0.80 s, 1.73, 1.63 | 21.9 m/s, 16.7° | 16.6 m/s, 17.8°, +4880, grip | 0.71 m / 0.18 s / 15.2 |
| M2 | Flat drive | 0, 1.0 | 35, +5.6°, +800 | 21.0, 0.75, 1.41, 1.31 | 23.2, 13.1° | 17.5, 13.9°, +3630, slide | 0.54 / 0.17 / 16.2 |
| M3 | Club FH | 0, 0.9 | 24, +14.7°, +1500 | 20.0, 1.06, 2.17, 2.06 | 16.6, 23.4° | 12.3, 25.4°, +3460, grip | 1.13 / 0.35 / 10.4 |
| M4 | Slice BH | 0, 1.0 | 26, +5.5°, −1500 | 20.5, 0.98, 1.43, 1.32 | 17.7, 14.0° | 13.0, 15.3°, +1090, slide | 0.54 / 0.27 / 11.7 |
| M5 | Flat 1st serve | 0, 2.85 | 55, −5.4°, +1500 | 17.5, 0.39, –, 1.22 | 38.9, 13.5° | 28.9, 14.5°, +6400, slide | 1.15 / 0.24 / 25.0 |
| M6 | Kick serve (2D) | 0, 2.75 | 40, −1.3°, +4000 | 17.0, 0.51, –, 1.40 | 28.9, 17.8° | 22.8, 18.1°, +6600, grip | 1.41 / 0.33 / 19.2 |
| M7 | Topspin lob | 0, 1.0 | 20, +29.7°, +3000 | 22.0, 1.59, 4.27, 4.25 | 14.0, 40.8° | 12.3, 36.2°, +2880, grip | 1.14 / 0.18 / 10.9 |
| M8 | Defensive lob | 0, 0.8 | 22, +18.9°, +500 | 22.0, 1.34, 2.79, 2.77 | 14.9, 28.4° | 10.3, 33.4°, +2770, grip | 0.96 / 0.21 / 8.9 |
| M9 | Drop shot | 8, 0.9 | 12, +4.2°, −2500 | 14.5, 0.58, 0.95, 0.72 | 11.2, 19.7° | 7.2, 25.1°, −270, slide | — |
| M10 | ITF drop test | h = 2.54 m, v = 0 | | impact 7.06 m/s | | rebound 1.42 m with e_y_eff = 0.748 on hard (must be 1.35–1.47) | — |

Clay variant of M1: after bounce 16.6 m/s at 18.4°, base h 0.74. Clay variant of M6: base h 1.49. Grass variant of M1: base h 0.68.

Notes on the vectors:
- M1/M2 bounce lower at the baseline (0.5–0.7 m) than the pro norm (1.0–1.6 m). Real pro rally balls usually land steeper (20–25°) with more net clearance. Use M3/M6 for "high bounce" checks.
- If playtesting shows bounces are systematically too low, the first knob is the post-bounce Magnus. Post-bounce spin of 4–6k rpm gives S ≈ 1, and the C_L cap of 0.35 binds. Try a cap of 0.30. Second knob: e_y +0.02.
- Do NOT reduce μ.

**Integrator acceptance:** T1–T7 inside tolerance with a 1 ms fixed step (RK4 or semi-implicit Euler at 1 kHz substeps). Energy check: in vacuum mode, total energy drift < 0.1% over 2 s.

---
## 8. RECOMMENDED constants (copy into code)
```
BALL_MASS=0.0577; BALL_RADIUS=0.0335; BALL_ALPHA=0.55 (I=a m R^2)
RHO_AIR=1.21; G=9.81; CD=0.55; CL(S)=min(0.35, S/(2S+1)), S=R|w|/v
SPIN_DECAY_K=0.0067 /m   (dw/dt = -K*v*w)
BOUNCE: HARD{ey .80, mu .60, ex .10}  CLAY{ey .83, mu .75, ex .10}  GRASS{ey .78, mu .58, ex .05}
        ey_eff = clamp(ey - 0.008(|vn|-8), ey-0.12, ey+0.03) - 0.06*sin(theta_incidence)^4
RACKET: M .320, L .685, balance .325 from butt, SW .0320 @.10, Icm .0158, Itwist .00145,
        string-bed centre .52 from butt, head inner 0.325 x 0.250 ellipse
        Me: 1/Me = 1/M + b^2/Icm + x^2/Itw ; eA=(e_bs - m/Me)/(1+m/Me), e_bs .85 (.80 at rim, .60 frame)
        v_out_n = eA v_in_n + (1+eA) V_n ; tangential: grip-slip, mu_s .40, e_T .15, alpha .55
NET: 0.914 centre, 1.07 posts at 0.914 outside doubles lines; cord COR .25; mesh COR .1
COURT: 23.77 x 10.97 (singles 8.23); service line 6.40 from net; lines 0.05; run-off 6.40/3.66 (pro 8.23/4.57)
```
