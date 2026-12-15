import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OngletEmargement } from './OngletEmargement'

// Affichage : pleine largeur du logiciel, et cartes des demi-journées dans un cadre par jour (maquette prototype-sessions ›
// Émargement, emday2 / emcard) : la date et le nombre de demi-journées en haut du cadre.
// Onglet plus professionnel (prototype-interface-amelioree) : périodes en boutons arrondis séparés, plus de cadre autour
// de l'onglet ; carte compacte : carré « AM » / « PM », demi-journée, horaires et pastille sur une ligne, ligne d'aide
// (avec la progression en cours et clôturée), boutons en bas à droite.
const lire = (fichier) => readFileSync(resolve(process.cwd(), fichier), 'utf-8')
const EMARGEMENT = lire('src/emargement/emargement.css')
const INDEX = lire('src/index.css')
const regle = (css, selecteur) => {
  const debut = css.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : css.slice(css.indexOf('{', debut) + 1, css.indexOf('}', debut))
}

const feuille = (statut, extra = {}) => ({ id: 1, date: '2026-12-07', periode: 'MATIN', periode_libelle: 'Matin',
  heure_debut: '9h00', heure_fin: '12h30', statut, attendus: 2, signes: 0, formateur: 'Nadia Benali', ...extra })

function afficher(f) {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ aujourd_hui: '2026-12-07', feuilles: [f].flat() }) })))
  render(<MemoryRouter><OngletEmargement session={{ id: 5 }} /></MemoryRouter>)
}
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

// Échelle de l'interface : sur ordinateur, tout le logiciel est affiché à 85 % (zoom de la racine), sans que
// l'utilisateur change son zoom ; téléphone inchangé ; fenêtre toujours remplie ; aucun texte sous 11 px à l'écran
describe('Échelle de l’interface (85 % sur ordinateur)', () => {
  const tousLesCss = () => Object.values(import.meta.glob('../**/*.css', { query: '?raw', import: 'default', eager: true }))

  it('une seule valeur : --echelle à 85 % et zoom de la racine au-dessus de 760 px ; 1 sur téléphone', () => {
    expect(INDEX).toContain(':root{--echelle:1;--texte-min:0px}')
    expect(INDEX).toContain('@media (min-width:761px){:root{--echelle:.85;--texte-min:calc(11px / var(--echelle));zoom:var(--echelle)}}')
  })

  it('grands écrans (demandes BA du 13/12 et du 15/12/2026) : l’échelle grandit moins vite, environ 2 000 px de largeur utile', () => {
    const paliers = [...INDEX.matchAll(/@media \(min-width:(\d+)px\)\{:root\{--echelle:([\d.]+)\}\}/g)].map(([, l, e]) => [Number(l), Number(e)])
    expect(paliers).toEqual([[1600, 0.85], [1760, 0.88], [1920, 0.95], [2240, 1.1], [2560, 1.25], [2880, 1.45], [3400, 1.7]])
    for (const [largeur, echelle] of paliers) {
      expect(largeur / echelle).toBeGreaterThan(1850)
      expect(largeur / echelle).toBeLessThan(2100)
    }
    // Vers 1 900 px de large : 88 % au lieu de 100 %, tout est 12 % plus petit
    expect(paliers.find(([l]) => l === 1760)[1]).toBe(0.88)
    // Le texte suit toujours la même règle (N px à 85 %), et l'ordinateur portable reste à 85 %
    expect(INDEX).toContain('@media (min-width:761px){:root{--px-texte:calc(1px / .85)}}')
  })

  it('les unités de fenêtre (vh, vw) sont toutes divisées par l’échelle : menu et fenêtres remplissent l’écran', () => {
    expect(regle(INDEX, '.app')).toContain('min-height:calc(100vh / var(--echelle))')
    expect(regle(INDEX, '.sidebar')).toContain('height:calc(100vh / var(--echelle))')
    for (const css of tousLesCss()) expect(css.replaceAll(/calc\(\d+(\.\d+)?v[hw] \/ var\(--echelle\)\)/g, '')).not.toMatch(/\d(\.\d+)?v[hw]\b/)
  })

  // Demande BA du 13/12/2026 : le texte garde sa taille choisie malgré les 85 % (calc(N * var(--px-texte)) = N px à l'écran)
  it('textes non réduits par les 85 % : toutes les tailles en calc(N * var(--px-texte)), au moins 11 px à l’écran', () => {
    expect(INDEX).toContain(':root{--px-texte:1px}')
    expect(INDEX).toContain('@media (min-width:761px){:root{--px-texte:calc(1px / .85)}}')
    for (const css of tousLesCss()) {
      expect(css).not.toMatch(/font-size: *(max\()?\d+(\.\d+)?px/)
      for (const [, taille] of css.matchAll(/font-size: *calc\((\d+(?:\.\d+)?) \* var\(--px-texte\)\)/g)) expect(Number(taille)).toBeGreaterThanOrEqual(11)
    }
  })
})

// Menu latéral (Prototype-menu-lateral) collé au bord gauche depuis la maquette L3 (13/12/2026) : hauteur de l'écran avec
// l'échelle, réduit à 68 px en icônes (ordinateur seulement) ; téléphone : menu ouvert par ☰ comme avant
describe('Menu latéral collé au bord', () => {
  it('collé au bord gauche, toute la hauteur de l’écran avec l’échelle, fine ligne à droite sans ombre, 316 px ; bouton de réduction à l’intérieur', () => {
    const barre = regle(INDEX, '.sidebar')
    for (const morceau of ['position:sticky', 'top:0', 'width:316px', 'height:calc(100vh / var(--echelle))', 'margin:0',
      'border-radius:0', 'box-shadow:1px 0 0 #E2E8F0;']) expect(barre).toContain(morceau)
    expect(regle(INDEX, '.sb-plier')).toContain('right:12px;top:24px')
    expect(regle(INDEX, '.sidebar.reduite .sb-plier')).toContain('right:-12px') // menu réduit : bouton sur le bord
    // Couleurs de la maquette O6 (13/12/2026) : logo, fond blanc avec halo violet, points ronds, carrés d'icônes teintés
    expect(regle(INDEX, '.logo-badge')).toContain('background:linear-gradient(135deg,#14B8A6,#3B82F6)')
    expect(barre).toContain('background:radial-gradient(240px 140px at 100% 0%,rgba(192,132,252,.14),rgba(255,255,255,0) 70%),#FFFFFF')
    expect(regle(INDEX, '.nav-titre i')).toContain('border-radius:50%')
    expect(regle(INDEX, '.nav-ico')).toContain('color:var(--c-encre,var(--c));background:var(--c-fond,')
    expect(regle(INDEX, '.nav a,.nav .nav-a')).toContain('height:40px')
    expect(regle(INDEX, '.nav-ico')).toContain('width:30px;height:30px;border-radius:9px')
  })

  it('menu réduit à 68 px sur ordinateur, nom en bulle au survol ; téléphone : pas de bouton de réduction', () => {
    const css = INDEX.replaceAll('\r\n', '\n') // fins de ligne Windows ou Linux
    expect(css).toContain('@media (min-width:761px){\n  .sidebar.reduite{width:68px;')
    expect(css).toContain('.sidebar.reduite [data-bulle]:hover::after{content:attr(data-bulle);')
    expect(css).toContain('  .sidebar.ouverte{transform:none;box-shadow:var(--ombre-forte)}\n  .sb-plier{display:none}')
    // Menu fermé sur téléphone : pas d'ombre, sinon elle déborde en bande grise sur le bord gauche (13/12/2026)
    expect(css).toContain('transition:transform .2s,box-shadow .2s;box-shadow:none}')
    // Sur téléphone, le menu ouvert reste une carte arrondie
    expect(css).toContain('margin:12px;border:1px solid #E7ECF1;border-radius:18px;z-index:20;')
  })
})

describe('Pleine largeur du logiciel', () => {
  // Maquette M1 (13/12/2026, toutes les pages) : contenu « à plat » sur fond blanc, directement après le menu, jusqu'au bord
  // droit ; barre du haut à plat (filet en bas, ni arrondi ni ombre). Espace blanc de 40 px après le menu, 32 px à droite (15/12/2026)
  it('contenu à plat sur fond blanc, sans largeur maximale ni centrage, 40 px à gauche et 32 px à droite ; barre du haut à plat', () => {
    const contenu = regle(INDEX, '.contenu')
    expect(contenu).not.toContain('max-width')
    expect(contenu).not.toContain('margin:0 auto')
    expect(contenu).toContain('margin:0')
    expect(contenu).toContain('padding:0 32px 48px 40px')
    expect(contenu).toContain('background:var(--carte)')
    const barre = regle(INDEX, '.topbar')
    for (const morceau of ['margin:0 -32px 18px -40px', 'padding:12px 32px 12px 40px', 'border-bottom:1px solid var(--line)', 'border-radius:0', 'box-shadow:none']) expect(barre).toContain(morceau)
    expect(regle(INDEX, '.contenu .wrap')).toBe('max-width:none;margin:0')
  })

  it('espace blanc de 40 px partout : menu sans ombre, en-tête en bande de la fiche session après l’espace, cloche à 32 px du bord', () => {
    expect(regle(INDEX, '.sidebar')).not.toContain('rgba(15,23,42,.07)')
    expect(regle(INDEX, '.contenu')).toContain('background:var(--carte)')
    const sessions = lire('src/sessions/sessions.css')
    const bandeau = regle(sessions, '.fs-bandeau')
    expect(bandeau).toContain('margin:0 -32px 0 0')
    expect(bandeau).toContain('padding:20px 32px 20px 0')
    expect(sessions).toContain('.contenu:has(.fs-page) .topbar{position:absolute;top:14px;right:32px;')
    // Téléphone inchangé
    expect(INDEX).toContain('  .contenu{padding:0 12px 40px}')
    expect(INDEX).toContain('  .sidebar.ouverte{transform:none;box-shadow:var(--ombre-forte)}')
    expect(sessions).toContain('.fs-bandeau{margin:0 -12px;padding:16px 12px}')
  })

  it('aucune page ne garde sa propre largeur maximale centrée (Bibliothèque, fiche session)', () => {
    expect(lire('src/styles/modeles.css')).not.toContain('.contenu:has(> .modeles)')
    const fichePage = regle(lire('src/sessions/sessions.css'), '.fs-page')
    expect(fichePage).not.toContain('max-width')
    expect(fichePage).not.toContain('margin:0 auto')
  })

  it('le formulaire de la formation garde une largeur de lecture, aligné à gauche', () => {
    const base = regle(lire('src/styles/maquette.css'), '.grid-base')
    expect(base).toContain('max-width:960px')
    expect(base).not.toContain('margin')
  })
})

describe('Un cadre par jour, des cartes pour les demi-journées (prototype-sessions, emday2 / emcard)', () => {
  it('un cadre blanc par jour : la date, « Aujourd’hui » et « 2 demi-journées » à droite', async () => {
    afficher([feuille('A_LANCER'), feuille('A_VENIR', { id: 2, periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '13h30', heure_fin: '17h00' })])
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    const jour = carte.closest('.em-jour')
    expect(jour.querySelector('h3').textContent).toBe('Lundi 7 décembreAujourd’hui')
    expect(jour.querySelector('.em-jour-sous').textContent).toBe('2 demi-journées')
    expect(jour.querySelectorAll('article')).toHaveLength(2)
    const cadre = regle(EMARGEMENT, '.em-jour')
    expect(cadre).toContain('border:1px solid #E5EAED')
    expect(cadre).toContain('border-radius:16px')
    // un seul cadre par jour : plus de cadre (card) autour de l'onglet
    expect(jour.closest('.em-onglet').className).toBe('em-onglet')
    expect(regle(EMARGEMENT, '.em-jour-sous')).toContain('margin-left:auto')
  })

  it('une seule demi-journée : « 1 demi-journée »', async () => {
    afficher(feuille('A_LANCER'))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.closest('.em-jour').querySelector('.em-jour-sous').textContent).toBe('1 demi-journée')
  })

  it('matin : carré « AM » vert, « Matin », horaires et pastille sur une ligne ; la ligne d’aide ; les boutons en bas', async () => {
    afficher(feuille('A_LANCER'))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.className).toBe('em-demi em-demi-matin')
    const [haut, actions] = carte.children
    const carre = haut.firstElementChild
    expect([carre.className, carre.textContent, carre.getAttribute('aria-hidden')]).toEqual(['em-demi-ic', 'AM', 'true'])
    const tete = haut.querySelector('.em-demi-tete')
    expect(tete.textContent).toBe('Matin 9 h 00 – 12 h 30À lancer')
    expect(tete.lastElementChild.className).toMatch(/^pill /)
    expect(haut.querySelector('.em-demi-sous').textContent).toBe('2 apprenants attendus')
    expect(haut.querySelector('.em-progres')).toBeNull()
    expect(actions.className).toBe('em-demi-actions')
    expect([...actions.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Ouvrir', '▶ Lancer'])
    expect(regle(EMARGEMENT, '.em-demi-matin .em-demi-ic')).toBe('background:#0F766E')
    expect(regle(EMARGEMENT, '.em-demi-ic')).toContain('color:#fff')
  })

  it('après-midi en cours : carré « PM » vert foncé, fond orange clair, le formateur, la barre et « 1 / 2 signés »', async () => {
    afficher(feuille('EN_COURS', { periode: 'APRES_MIDI', periode_libelle: 'Après-midi', heure_debut: '13h30', heure_fin: '17h00', signes: 1 }))
    const carte = await screen.findByRole('article', { name: 'Après-midi 13 h 30 – 17 h 00' })
    expect(carte.className).toBe('em-demi em-demi-apres em-demi-en-cours')
    expect(carte.querySelector('.em-demi-ic').textContent).toBe('PM')
    expect(carte.querySelector('.em-demi-sous').textContent).toBe('Nadia Benali1 / 2 signés')
    expect(carte.querySelector('.em-progres span').style.width).toBe('50%')
    expect(carte.querySelector('.em-progres').getAttribute('aria-hidden')).toBe('true')
    expect([...carte.querySelectorAll('.em-demi-actions button')].map((b) => b.textContent)).toEqual(['Voir la feuille', 'QR code'])
    expect(regle(EMARGEMENT, '.em-demi-apres .em-demi-ic')).toBe('background:#0B3B36')
    expect(regle(EMARGEMENT, '.em-demi-en-cours')).toBe('border-color:#F2C27A;background:#FFFCF6')
    expect(regle(EMARGEMENT, '.em-progres')).toContain('width:90px')
  })

  it('clôturée : la progression ; session annulée : pas de ligne de boutons', async () => {
    afficher(feuille('CLOTUREE', { signes: 2 }))
    const carte = await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })
    expect(carte.querySelector('.em-signes').textContent).toBe('2 / 2 signés')
    expect(carte.querySelector('.em-progres span').style.width).toBe('100%')
    cleanup()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ aujourd_hui: '2026-12-07', feuilles: [feuille('A_LANCER')] }) })))
    render(<MemoryRouter><OngletEmargement session={{ id: 5, statut: 'ANNULEE' }} /></MemoryRouter>)
    expect((await screen.findByRole('article', { name: 'Matin 9 h 00 – 12 h 30' })).querySelector('.em-demi-actions')).toBeNull()
  })

  it('cartes compactes, boutons de 32 px en bas à droite après un trait fin ; survol ; côte à côte puis empilées sous 1150 px', () => {
    expect(regle(EMARGEMENT, '.em-demi')).not.toContain('min-height')
    expect(regle(EMARGEMENT, '.em-demi-actions .btn')).toContain('height:32px')
    expect(regle(EMARGEMENT, '.em-demi-actions')).toContain('justify-content:flex-end')
    expect(regle(EMARGEMENT, '.em-demi-actions')).toContain('border-top:1px solid #EEF2F4')
    expect(regle(EMARGEMENT, '.em-demi:hover')).toContain('border-color:var(--brand)')
    expect(regle(EMARGEMENT, '.em-demi:hover')).toContain('box-shadow')
    expect(EMARGEMENT).toContain('@media (prefers-reduced-motion:reduce){.em-demi{transition:none}}')
    expect(EMARGEMENT).toContain('@media (max-width:1150px){.em-demis{grid-template-columns:1fr}}')
  })
})

describe('Choix de la période : boutons arrondis séparés', () => {
  it('un point de couleur par période, compteur en pastille ; bouton actif vert ; rôle tab, désactivé si vide', async () => {
    afficher([feuille('A_LANCER'), feuille('A_VENIR', { id: 2, date: '2026-12-09' })])
    const aujourdhui = await screen.findByRole('tab', { name: 'Aujourd’hui' })
    const avenir = screen.getByRole('tab', { name: /^À venir/ })
    const passees = screen.getByRole('tab', { name: /^Passées/ })
    expect(aujourdhui.getAttribute('aria-selected')).toBe('true')
    expect(aujourdhui.className).toBe('em-periode em-periode-aujourdhui actif')
    expect(passees.disabled).toBe(true)
    expect(avenir.querySelector('.em-periode-point').getAttribute('aria-hidden')).toBe('true')
    expect(avenir.querySelector('.em-nombre').textContent).toBe('1')
    const bouton = regle(EMARGEMENT, '.em-periode')
    expect(bouton).toContain('height:38px')
    expect(bouton).toContain('border-radius:999px')
    expect(bouton).toContain('font-size:calc(14 * var(--px-texte))')
    expect(regle(EMARGEMENT, '.em-periode-aujourdhui .em-periode-point')).toBe('background:#0F766E')
    expect(regle(EMARGEMENT, '.em-periode-avenir .em-periode-point')).toBe('background:#2563EB')
    expect(regle(EMARGEMENT, '.em-periode-point')).toContain('background:#94A3B8')
    expect(regle(EMARGEMENT, '.em-periode.actif')).toContain('background:#0F766E')
    expect(regle(EMARGEMENT, '.em-periode.actif')).toContain('color:#fff')
    expect(regle(EMARGEMENT, '.em-nombre')).toContain('background:#EEF2F4')
    expect(regle(EMARGEMENT, '.em-periode:focus-visible')).toBe('outline:2px solid #0F766E;outline-offset:2px')
  })
})
