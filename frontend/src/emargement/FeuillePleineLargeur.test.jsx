import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { FeuilleEmargement } from './FeuilleConsultation'

// Feuille de la Session comme le prototype (prototype-sessions › « Ouvrir ») : le haut du modèle en pleine largeur,
// aligné avec les tableaux ; en-tête de l'organisme à gauche ; cases « Signature » vides avec une ligne pointillée ;
// phrase du bas en petit. Styles limités à .em-feuille : la Bibliothèque (.doc-feuille seule) ne change pas.
const CSS = readFileSync(resolve(process.cwd(), 'src/emargement/emargement.css'), 'utf-8')
const BIBLIOTHEQUE = readFileSync(resolve(process.cwd(), 'src/styles/modeles.css'), 'utf-8')
const regle = (feuille, selecteur) => {
  const debut = feuille.indexOf(`\n${selecteur}{`)
  return debut < 0 ? '' : feuille.slice(feuille.indexOf('{', debut) + 1, feuille.indexOf('}', debut))
}

const FEUILLE = {
  id: 3, date: '2027-01-12', periode_libelle: 'Matin', heure_debut: '9h00', heure_fin: '12h30', statut: 'A_VENIR',
  signes: 0, attendus: 2, lieu: 'En salle', formateur: 'Nadia Benali', formation: 'Excel', date_libelle: '12/01/2027',
  organisme: { nom: 'Centre', nda: '', adresse: '' }, signature_formateur: null,
  apprenants: [{ id: 1, nom: 'Paul Garnier', signature: null }, { id: 2, nom: 'Inès Moreau', signature: 'data:image/png;base64,P',
    signe_a: '9h04', statut: 'PRESENT', statut_libelle: 'Présent' }],
  presentation: {
    avant: '<div class="eh"><span>Centre Lumière<br>1 rue de Lyon<br>SIRET 123 · NDA 117</span></div><h1>FEUILLE D’ÉMARGEMENT</h1>'
      + '<table><tbody><tr><th>Formation</th><td>Excel</td></tr></tbody></table>',
    apres: '<p>Une feuille par demi-journée.</p>',
  },
}
afterEach(cleanup)

describe('Feuille d’émargement en pleine largeur, comme le prototype', () => {
  it('haut du modèle, tableaux et phrase du bas dans la même carte ; en-tête de l’organisme repris du modèle', () => {
    render(<FeuilleEmargement feuille={FEUILLE} />)
    const carte = screen.getByRole('article', { name: /^Feuille d’émargement/ })
    const haut = screen.getByRole('article', { name: 'Haut de la feuille (modèle)' })
    expect(carte.contains(haut)).toBe(true)
    expect(haut.querySelector('.doc-entete').textContent).toBe('Centre Lumière1 rue de LyonSIRET 123 · NDA 117')
    const bas = screen.getByRole('article', { name: 'Bas de la feuille (modèle)' })
    expect(bas.parentElement.className).toBe('em-feuille-bas')
    expect(bas.textContent).toBe('Une feuille par demi-journée.')
  })

  it('cases « Signature » vides avec une ligne pointillée tant que personne n’a signé', () => {
    render(<FeuilleEmargement feuille={FEUILLE} />)
    const cases = [...document.querySelectorAll('.em-case')]
    expect(cases.map((c) => Boolean(c.querySelector('.em-case-vide')))).toEqual([true, false, true]) // Paul, Inès, formateur
    expect(screen.getByRole('img', { name: 'Signature de Inès Moreau' })).toBeTruthy()
    expect(regle(CSS, '.em-case-vide')).toContain('border-bottom:1px dashed')
  })

  it('styles : pleine largeur, en-tête à gauche avec un trait, titre centré, 1re colonne grisée, bas en petit gris', () => {
    expect(regle(CSS, '.em-feuille .doc-feuille')).toContain('max-width:none')
    expect(regle(CSS, '.em-feuille .doc-feuille')).toContain('margin:0')
    const entete = regle(CSS, '.em-feuille .doc-entete')
    expect(entete).toContain('justify-content:flex-start')
    expect(entete).toContain('text-align:left')
    expect(entete).toContain('border-bottom:1px solid')
    expect(regle(CSS, '.em-feuille .doc-feuille h1')).toContain('text-align:center')
    expect(regle(CSS, '.em-feuille .doc-feuille th')).toContain('background:var(--surface-2)')
    expect(regle(CSS, '.em-feuille-bas .doc-feuille')).toContain('font-size:max(12px,var(--texte-min))')
    // Petit écran : pas de débordement (le texte passe à la ligne)
    expect(regle(CSS, '.em-feuille')).toContain('min-width:0')
    expect(regle(CSS, '.em-feuille .doc-feuille')).toContain('overflow-wrap:anywhere')
  })

  it('pas de titre « Apprenants » ni de nombre au-dessus du tableau ; « + Ajouter un apprenant » à droite', () => {
    const edition = { chercherApprenants: async () => [], ajouter: async () => {} }
    render(<FeuilleEmargement feuille={{ ...FEUILLE, modifiable: { apprenants: true } }} edition={edition} />)
    expect(screen.queryByText(/^Apprenants/)).toBeNull()
    expect(document.querySelector('.em-nombre')).toBeNull()
    const bouton = screen.getByRole('button', { name: '+ Ajouter un apprenant' })
    expect(bouton.parentElement.className).toBe('em-barre')
    expect(bouton.parentElement.nextElementSibling.tagName).toBe('TABLE')
    expect(regle(CSS, '.em-barre')).toContain('justify-content:flex-end')
    cleanup()
    // Consultation seule (écran du formateur) : ni titre ni bouton
    render(<FeuilleEmargement feuille={FEUILLE} />)
    expect(document.querySelector('.em-barre')).toBeNull()
    expect(screen.getByRole('columnheader', { name: 'Apprenant' })).toBeTruthy()
  })

  it('la Bibliothèque garde sa page A4 centrée (règle .doc-feuille inchangée)', () => {
    expect(regle(BIBLIOTHEQUE, '.doc-feuille')).toContain('max-width:794px')
    expect(regle(BIBLIOTHEQUE, '.doc-entete')).toContain('text-align:right')
  })
})
