import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { routes } from '../App'
import { BoutonFichier } from '../sessions/ChoixFichier'
import { FenetreChoixModeles } from '../sessions/FenetreChoixModeles'

// SCRUM-297 « Règlement intérieur » : carte des Documents types juste après les CGV (RG3), éditeur sans signature
// électronique (RG5), étiquette « Conseillé » dans « Choisir dans mes modèles » pour la ligne REGLEMENT du plan type (RG7).
// GET /modeles/ simulé tel que le backend le renvoie (10 documents dans l'ordre d'affichage).
const TYPES = [['PROGRAMME', 'Programme de la formation'], ['CGV', 'Conditions générales de vente'],
  ['REGLEMENT', 'Règlement intérieur'], ['CONVENTION', 'Convention de formation'], ['CONTRAT', 'Contrat de formation'],
  ['CONVOCATION', 'Convocation'], ['CONTRAT_SOUS_TRAITANCE', 'Contrat de sous-traitance'], ['EMARGEMENT', 'Feuille d\'émargement'],
  ['ATTESTATION', 'Attestation de fin de formation'], ['CERTIFICAT', 'Certificat de réalisation']]
const REGLEMENT = {
  type: 'REGLEMENT', nom: 'Règlement intérieur', statut: 'ORIGINE', signable: false, signature: null, date_maj: null,
  nom_fichier_importe: null, contenu: '<h1>RÈGLEMENT INTÉRIEUR</h1><p>applicable aux stagiaires de {{org_nom}}</p>',
  variables: [{ code: 'org_nom', libelle: 'Nom de l\'organisme' }],
}
const ok = (json) => ({ ok: true, status: 200, json: async () => json })

function simulerBackend() {
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    if (url.endsWith('/auth/moi')) return ok({ id: 1, email: 'camille@organisme.fr' })
    if (url.endsWith('/variables/')) return ok([{ code: 'org_nom', libelle: 'Nom de l\'organisme', categorie: 'Organisme', exemple: 'ANASHOP Formation' }])
    if (url.endsWith('/modeles/reglement')) return ok(REGLEMENT)
    if (url.endsWith('/modeles/')) {
      return ok({ modeles: TYPES.map(([type, nom]) => ({ ...REGLEMENT, type, nom, contenu: `<h1>${nom}</h1>`,
        signature: type === 'CONTRAT' ? { signataires: ['apprenant'] } : null })) })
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

const afficher = (adresse) => render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: [adresse] })} />)

describe('Règlement intérieur dans la Bibliothèque (SCRUM-297)', () => {
  it('CA1 (RG3) : carte juste après les CGV, carré bleu des documents d’information, « Modèle d’origine », « Dupliquer », pas « À signer »', async () => {
    simulerBackend()
    afficher('/bibliotheque/documents-types')
    const carte = await screen.findByRole('article', { name: 'Règlement intérieur' })
    const noms = screen.getAllByRole('article', { name: (nom) => TYPES.some(([, n]) => n === nom) }).map((c) => c.getAttribute('aria-label'))
    expect(noms.slice(1, 4)).toEqual(['Conditions générales de vente', 'Règlement intérieur', 'Convention de formation'])
    expect(within(carte).getByRole('link', { name: 'Règlement intérieur' }).className).toContain('mod-type-reglement')
    expect(within(carte).getByText('Modèle d’origine')).toBeTruthy()
    expect(within(carte).getByRole('button', { name: 'Dupliquer' })).toBeTruthy()
    expect(within(carte).queryByText('À signer')).toBeNull()
    expect(within(screen.getByRole('article', { name: 'Contrat de formation' })).getByText('À signer')).toBeTruthy()
  })

  it('CA8 (RG5) : éditeur des documents types, sans « Envoyer pour signature » ni « Signature électronique »', async () => {
    simulerBackend()
    afficher('/bibliotheque/documents-types/reglement')
    await screen.findByRole('textbox', { name: 'Règlement intérieur' })
    expect(screen.getByRole('button', { name: 'Télécharger en Word' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Voir le modèle d’origine' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Envoyer pour signature' })).toBeNull()
    expect(screen.queryByRole('region', { name: 'Signature électronique' })).toBeNull()
  })
})

describe('« Conseillé » dans « Choisir dans mes modèles » (SCRUM-297, RG7)', () => {
  const BIBLIOTHEQUE = [
    { type: 'DOCUMENT', reference: 'CGV', nom: 'Conditions générales de vente', statut: 'Modèle d’origine' },
    { type: 'DOCUMENT', reference: 'REGLEMENT', nom: 'Règlement intérieur', statut: 'Modèle d’origine' },
    { type: 'DOCUMENT', reference: 'formation-3', nom: 'Règlement intérieur', statut: 'Modèle de la formation', dossier: 'Excel avancé' },
  ]
  const ouvrirDocumentsTypes = () => fireEvent.click(screen.getByRole('button', { name: /^Documents types/ }))
  const conseilles = () => screen.queryAllByText('Conseillé').map((e) => e.closest('article').getAttribute('aria-label'))

  it('seulement sur le document type conseillé, pas sur la copie de la formation', () => {
    render(<FenetreChoixModeles bibliotheque={BIBLIOTHEQUE} choisis={[]} type="DOCUMENT" unique conseille="REGLEMENT"
                                onAjouter={() => {}} onFermer={() => {}} />)
    ouvrirDocumentsTypes()
    expect(conseilles()).toEqual(['Règlement intérieur'])
    fireEvent.click(screen.getByRole('button', { name: 'Mes modèles' }))
    fireEvent.click(screen.getByRole('button', { name: /^Ouvrir le dossier Excel avancé/ }))
    expect(conseilles()).toEqual([])
  })

  async function ouvrirDepuisLaLigne(codePlan, nomEnvoi) {
    render(<BoutonFichier session={{ id: 5 }} attente="DOCUMENT" nomEnvoi={nomEnvoi} codePlan={codePlan}
                          bibliotheque={BIBLIOTHEQUE} onChoisi={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`${nomEnvoi}$`) }))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Choisir dans mes modèles' }))
    await screen.findByRole('dialog', { name: 'Choisir dans mes modèles' })
    ouvrirDocumentsTypes()
  }

  it('CA5 : depuis la ligne « Règlement intérieur » du plan type', async () => {
    await ouvrirDepuisLaLigne('REGLEMENT', 'Règlement intérieur')
    expect(conseilles()).toEqual(['Règlement intérieur'])
  })

  it('pas d’étiquette depuis une autre ligne du plan type', async () => {
    await ouvrirDepuisLaLigne('PROGRAMME', 'Programme')
    expect(conseilles()).toEqual([])
  })
})
