import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import TableauDeBord from './TableauDeBord'

// SCRUM-280 : tableau de bord (Prototype-tableau-de-bord), affichage seulement, données d'exemple
// GET /auth/moi : compte connecté (prénom) ou personne (401)
let compte = null
beforeEach(() => {
  compte = { id: 1, email: 'nassiba@organisme.fr', prenom: 'nassiba', nom: 'Brahimi', organisme: { id: 1 } }
  vi.stubGlobal('fetch', vi.fn(async () => (compte
    ? { ok: true, status: 200, json: async () => compte }
    : { ok: false, status: 401, json: async () => ({ code: 'NON_CONNECTE' }) })))
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const afficher = () => render(<TableauDeBord />)
const cartes = () => within(screen.getByRole('region', { name: 'Chiffres clés' })).getAllByRole('article')
const texte = (e) => e.textContent.replace(/\s/g, ' ')
const CSS = readFileSync(resolve(process.cwd(), 'src/tableauDeBord/tableauDeBord.css'), 'utf-8')
const regle = (selecteur) => {
  const debut = CSS.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : CSS.slice(CSS.indexOf('{', debut) + 1, CSS.indexOf('}', debut))
}

describe('En-tête', () => {
  it('« Bonjour » suivi du prénom de l’utilisateur connecté, avec une majuscule', async () => {
    afficher()
    expect(await screen.findByRole('heading', { level: 1, name: 'Bonjour Nassiba' })).toBeTruthy()
  })

  it('sans prénom connu : « Bonjour » seul', async () => {
    compte = null
    afficher()
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled())
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Bonjour')
  })
})

describe('Les 3 cartes et le sélecteur de période', () => {
  it('3 cartes : chiffre d’affaires estimé, taux de remplissage, taux de présence, avec leur évolution (Ce mois-ci)', () => {
    afficher()
    const [ca, remplissage, presence] = cartes()
    expect(texte(ca)).toBe('+21 %18 450€Chiffre d’affaires estimé')
    expect(texte(remplissage)).toBe('+4 pts76%Taux de remplissage')
    expect(texte(presence)).toBe('+3 pts94%Taux de présence')
    for (const carte of cartes()) {
      expect(carte.querySelector('.tdb-carte-ic svg')).not.toBeNull()
      expect(carte.querySelector('.tdb-evolution svg')).not.toBeNull()
    }
  })

  it('« Ce mois-ci » est choisi par défaut, parmi les 4 périodes', () => {
    afficher()
    const periodes = within(screen.getByRole('group', { name: 'Période' })).getAllByRole('button')
    expect(periodes.map((b) => b.textContent)).toEqual(['Ce mois-ci', 'Mois dernier', '3 derniers mois', 'Cette année'])
    expect(periodes.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false'])
  })

  it('changer de période change les valeurs des 3 cartes, et seulement elles', () => {
    afficher()
    const graphiqueAvant = screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' }).textContent
    fireEvent.click(screen.getByRole('button', { name: 'Cette année' }))
    expect(screen.getByRole('button', { name: 'Cette année' }).getAttribute('aria-pressed')).toBe('true')
    expect(cartes().map(texte)).toEqual(['+21 %182 400€Chiffre d’affaires estimé', '+3 pts73%Taux de remplissage', '+3 pts90%Taux de présence'])
    expect(screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' }).textContent).toBe(graphiqueAvant)
    fireEvent.click(screen.getByRole('button', { name: 'Mois dernier' }))
    expect(cartes().map(texte)).toEqual(['−10 %15 200€Chiffre d’affaires estimé', '+4 pts72%Taux de remplissage', '+2 pts91%Taux de présence'])
    expect(cartes()[0].querySelector('.tdb-evolution').textContent).toBe('−10 %')
  })
})

describe('Graphique', () => {
  it('courbe du chiffre d’affaires des 6 derniers mois : valeurs, mois, montant prévu en pointillés', () => {
    afficher()
    expect(screen.getByRole('heading', { name: 'Évolution du chiffre d’affaires estimé' })).toBeTruthy()
    expect(screen.getByText('Montant estimé sur les 6 derniers mois · en pointillés : montant prévu')).toBeTruthy()
    const dessin = screen.getByRole('img', { name: 'Évolution du chiffre d’affaires estimé' })
    expect([...dessin.querySelectorAll('.tdb-valeur')].map((t) => t.textContent)).toEqual(['9,8 k€', '7,2 k€', '14,6 k€', '19,9 k€', '15,2 k€', '18,5 k€'])
    expect([...dessin.querySelectorAll('.tdb-mois')].map((t) => t.textContent)).toEqual(['Juil.', 'Août', 'Sept.', 'Oct.', 'Nov.', 'Déc.'])
    expect(dessin.querySelector('.tdb-mois.actuel').textContent).toBe('Déc.')
    expect(dessin.querySelector('.tdb-prevu text').textContent).toBe('prévu 31,1 k€')
    expect(dessin.querySelector('.tdb-prevu line').getAttribute('stroke-dasharray')).toBe('3 6')
    // Mois en cours : point plein (les autres sont vides)
    const points = [...dessin.querySelectorAll('g > circle')]
    expect(points.at(-1).getAttribute('fill')).toBe('#0E4A5C')
    expect(points[0].getAttribute('fill')).toBe('#fff')
  })

  it('« Nombre de sessions » change la courbe et le titre ; « Chiffre d’affaires » revient', () => {
    afficher()
    const bouton = screen.getByRole('button', { name: 'Nombre de sessions' })
    expect(bouton.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(bouton)
    expect(bouton.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: 'Évolution du nombre de sessions' })).toBeTruthy()
    expect(screen.getByText('Sessions réalisées sur les 6 derniers mois · en pointillés : sessions prévues')).toBeTruthy()
    const dessin = screen.getByRole('img', { name: 'Évolution du nombre de sessions' })
    expect([...dessin.querySelectorAll('.tdb-valeur')].map((t) => t.textContent)).toEqual(['3', '5', '6', '8', '7', '4'])
    expect(dessin.querySelector('.tdb-prevu text').textContent).toBe('prévu 9')
    fireEvent.click(screen.getByRole('button', { name: 'Chiffre d’affaires' }))
    expect(screen.getByRole('heading', { name: 'Évolution du chiffre d’affaires estimé' })).toBeTruthy()
  })
})

describe('Conformité Qualiopi', () => {
  it('icône, « Préparation à l’audit », « En bonne voie », 75 % conforme, indicateurs, formations incomplètes', () => {
    afficher()
    const bloc = screen.getByRole('region', { name: 'Conformité Qualiopi' })
    expect(bloc.querySelector('.tdb-qualiopi-ic svg')).not.toBeNull()
    expect(within(bloc).getByText('Préparation à l’audit')).toBeTruthy()
    expect(within(bloc).getByText('En bonne voie')).toBeTruthy()
    expect(texte(bloc.querySelector('.tdb-anneau-texte'))).toBe('75 %conforme')
    expect(within(bloc).getByText('indicateurs validés sur 32').previousSibling.textContent).toBe('24')
    expect(within(bloc).getByText('indicateurs à compléter').previousSibling.textContent).toBe('8')
    const incompletes = document.querySelector('.tdb-incompletes .tdb-action')
    expect(texte(incompletes)).toBe('4Formations incomplètesPreuves manquantesCompléter')
    expect(within(incompletes).getByRole('button', { name: 'Compléter : Formations incomplètes' })).toBeTruthy()
  })
})

describe('Actions à traiter', () => {
  it('en-tête avec le total (9), puis une ligne par action, les envois en échec en premier et surlignés', () => {
    afficher()
    const bloc = screen.getByRole('region', { name: 'Actions à traiter' })
    expect(within(bloc).getByText('Tâches qui demandent votre intervention')).toBeTruthy()
    expect(bloc.querySelector('.tdb-total').textContent).toBe('9')
    const lignes = within(bloc).getAllByRole('listitem')
    expect(lignes.map(texte)).toEqual([
      '2Envois en échecAdresse e-mail à vérifierCorriger',
      '3Documents manquantsÀ joindre avant l’envoiAjouter',
      '1Envoi en retardDate conseillée dépasséeVoir',
      '2Signatures en attenteConventions non signéesRelancer',
      '1Émargement à clôturerSession terminée, à fermerClôturer',
    ])
    expect(lignes[0].classList.contains('urgent')).toBe(true)
    expect(lignes.slice(1).some((l) => l.classList.contains('urgent'))).toBe(false)
    // Rouge foncé uniquement pour les envois en échec
    expect(lignes[0].style.getPropertyValue('--c')).toBe('#B42318')
    expect(lignes.slice(1).map((l) => l.style.getPropertyValue('--c'))).not.toContain('#B42318')
    for (const l of lignes) expect(l.querySelector('.tdb-action-ic svg')).not.toBeNull()
  })

  it('les boutons sont cliquables mais ne mènent encore nulle part (SCRUM-282)', () => {
    afficher()
    const bloc = screen.getByRole('region', { name: 'Actions à traiter' })
    const boutons = within(bloc).getAllByRole('button')
    expect(boutons.map((b) => b.textContent)).toEqual(['Corriger', 'Ajouter', 'Voir', 'Relancer', 'Clôturer'])
    for (const b of boutons) {
      expect(b.getAttribute('type')).toBe('button')
      expect(b.disabled).toBe(false)
      fireEvent.click(b)
    }
    expect(within(bloc).getAllByRole('listitem')).toHaveLength(5)
  })
})

describe('Clavier et débordement', () => {
  it('cartes atteignables au clavier (et boutons natifs), contour visible au focus', () => {
    afficher()
    for (const carte of cartes()) expect(carte.tabIndex).toBe(0)
    expect(cartes()[0].getAttribute('aria-label').replace(/\s/g, ' ')).toBe('Chiffre d’affaires estimé : 18 450 €, +21 %')
    for (const b of screen.getAllByRole('button')) expect(b.tagName).toBe('BUTTON')
    expect(regle('.tdb-carte:focus-visible,.tdb button:focus-visible')).toBe('outline:2px solid #0E4A5C;outline-offset:2px')
  })

  it('l’évolution reste dans la carte : elle passe à la ligne plutôt que de sortir, les colonnes peuvent rétrécir', () => {
    expect(regle('.tdb-carte-haut')).toContain('flex-wrap:wrap')
    expect(regle('.tdb-carte-haut')).toContain('min-width:0')
    expect(regle('.tdb-evolution')).toContain('max-width:100%')
    expect(regle('.tdb-cartes')).toContain('grid-template-columns:repeat(3,minmax(0,1fr))')
    expect(regle('.tdb-carte')).toContain('min-width:0')
    expect(regle('.tdb-grille')).toContain('grid-template-columns:minmax(0,1fr) calc(400 * var(--px-texte))')
    expect(CSS).toContain('@media (max-width:1180px){.tdb-grille{grid-template-columns:minmax(0,1fr)}}')
  })

  it('couleurs du prototype : bleu pétrole, ardoise, doré ; évolutions aux couleurs de l’Agent IA', () => {
    afficher()
    expect(cartes().map((c) => c.style.getPropertyValue('--k'))).toEqual(['#0E4A5C', '#475569', '#B7791F'])
    expect(regle('.tdb-evolution')).toContain('background:linear-gradient(135deg,#FDF2F8,#F3E8FF);color:#9333EA')
  })
})
