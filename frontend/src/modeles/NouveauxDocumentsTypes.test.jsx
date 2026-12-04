import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'

// SCRUM-245 « Disposer de 4 nouveaux documents types » (RG1, RG2, RG10) : GET /modeles/, /modeles/programme et
// /variables/ simulés tels que le backend les renvoie (9 documents dans l'ordre d'affichage avec le contrat de
// sous-traitance de RG-M01, 7 nouvelles variables)
const NOMS = ['Programme de la formation', 'Conditions générales de vente', 'Convention de formation',
  'Contrat de formation', 'Convocation', 'Contrat de sous-traitance', 'Feuille d\'émargement', 'Attestation de fin de formation',
  'Certificat de réalisation']
const TYPES = ['PROGRAMME', 'CGV', 'CONVENTION', 'CONTRAT', 'CONVOCATION', 'CONTRAT_SOUS_TRAITANCE', 'EMARGEMENT', 'ATTESTATION', 'CERTIFICAT']
const PROGRAMME = {
  type: 'PROGRAMME', nom: 'Programme de la formation', statut: 'ORIGINE', date_maj: null, nom_fichier_importe: null,
  contenu: '<h1>PROGRAMME DE FORMATION</h1><h3>Public visé</h3><p>{{formation_public}}</p><p>Mis à jour le {{formation_date_maj}}</p>',
  variables: [{ code: 'formation_public', libelle: 'Public visé' }, { code: 'formation_date_maj', libelle: 'Date de mise à jour du programme' }],
}
const CATALOGUE = [
  { code: 'session_date_debut', libelle: 'Date de début', categorie: 'Session', exemple: '12/01/2027' },
  { code: 'emargement_tableau', libelle: 'Tableau d\'émargement', categorie: 'Session', exemple: '(tableau)' },
  { code: 'formation_intitule', libelle: 'Intitulé de la formation', categorie: 'Formation', exemple: 'Management d’équipe' },
  { code: 'formation_public', libelle: 'Public visé', categorie: 'Formation', exemple: 'Managers de proximité, chefs d\'équipe' },
  { code: 'formation_delai_acces', libelle: 'Délais d\'accès', categorie: 'Formation', exemple: '15 jours' },
  { code: 'formation_tarif', libelle: 'Tarif public', categorie: 'Formation', exemple: '800 € HT' },
  { code: 'formation_financements', libelle: 'Financements mobilisables', categorie: 'Formation', exemple: 'OPCO' },
  { code: 'formation_indicateurs', libelle: 'Indicateurs de résultats', categorie: 'Formation', exemple: '4,6/5' },
  { code: 'formation_date_maj', libelle: 'Date de mise à jour du programme', categorie: 'Formation', exemple: '15/09/2026' },
]
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok(CATALOGUE)
    if (url.endsWith('/modeles/programme')) return ok(PROGRAMME)
    if (url.endsWith('/modeles/')) {
      return ok({ modeles: TYPES.map((type, i) => ({ ...PROGRAMME, type, nom: NOMS[i], contenu: `<h1>${NOMS[i].toUpperCase()}</h1>` })) })
    }
    return ok([])
  }))
}
beforeAll(() => {
  const vide = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] })
  Range.prototype.getClientRects ??= vide
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
})
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

function afficher(adresse) {
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)
}

describe('Nouveaux documents types (SCRUM-245)', () => {
  it('CA1 : 9 cartes dans l’ordre, chacune avec son repère de couleur et « Dupliquer »', async () => {
    simulerBackend()
    afficher('/bibliotheque/documents-types')
    await screen.findByRole('article', { name: 'Certificat de réalisation' })
    const cartes = screen.getAllByRole('article', { name: (nom) => NOMS.includes(nom) })
    expect(cartes.map((c) => c.getAttribute('aria-label'))).toEqual(NOMS)
    for (const [i, carte] of cartes.entries()) {
      expect(within(carte).getByRole('link', { name: NOMS[i] }).className).toContain(`mod-type-${TYPES[i].toLowerCase()}`)
      expect(within(carte).getByRole('button', { name: 'Dupliquer' })).toBeTruthy()
    }
  })

  it('CA3 : programme, « Aperçu avec des données d’exemple » : « Public visé » devient l’exemple', async () => {
    simulerBackend()
    afficher('/bibliotheque/documents-types/programme')
    await screen.findByRole('textbox', { name: 'Programme de la formation' })
    fireEvent.click(screen.getByRole('checkbox', { name: 'Aperçu avec des données d’exemple' }))
    const apercu = screen.getByRole('article', { name: 'Programme de la formation (aperçu)' })
    expect(apercu.textContent).toContain('Managers de proximité, chefs d\'équipe')
    expect(apercu.textContent).toContain('15/09/2026')
  })

  it('CA4 : panneau Variables : les 6 nouvelles variables Formation et le tableau d’émargement (Session)', async () => {
    simulerBackend()
    afficher('/bibliotheque/documents-types/programme')
    const panneau = await screen.findByRole('complementary', { name: 'Variables' })
    const formation = within(within(panneau).getByRole('group', { name: 'Formation' })).getAllByRole('button').map((b) => b.textContent)
    expect(formation).toEqual(['Intitulé de la formation', 'Public visé', 'Délais d\'accès', 'Tarif public',
      'Financements mobilisables', 'Indicateurs de résultats', 'Date de mise à jour du programme'])
    const session = within(within(panneau).getByRole('group', { name: 'Session' })).getAllByRole('button').map((b) => b.textContent)
    expect(session.at(-1)).toBe('Tableau d\'émargement')
  })
})
