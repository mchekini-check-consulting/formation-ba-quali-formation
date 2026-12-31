import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import PanneauApprenant from '../apprenants/PanneauApprenant'
import PanneauEntreprise from '../entreprises/PanneauEntreprise'
import PanneauFormateur from '../formateurs/PanneauFormateur'

// Complément SCRUM-208 : vérification de l'adresse e-mail en quittant le champ d'une fiche ; le serveur bloque aussi
// l'enregistrement d'un domaine inexistant (message à côté du champ, saisie conservée).
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

const BLOQUE = 'Le domaine « gmial.co » n’existe pas. Vérifiez l’adresse.'
const json = (corps, status = 200) => Promise.resolve(new Response(JSON.stringify(corps), { status }))

// Faux serveur : verifications[email] -> { erreur, suggestion } ; creation : réponse au POST de la fiche
function serveur({ verifications = {}, creation = null, panne = false } = {}) {
  const fetch = vi.fn((url, options = {}) => {
    if (url.endsWith('/emails/verification')) {
      if (panne) return Promise.reject(new TypeError('réseau'))
      const { email } = JSON.parse(options.body)
      return json(verifications[email] || { erreur: null, suggestion: null })
    }
    if (options.method === 'POST') return creation || json({ id: 1 }, 201)
    return json([])
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}
const verifications = (fetch) => fetch.mock.calls.filter(([url]) => url.endsWith('/emails/verification'))
  .map(([, o]) => JSON.parse(o.body).email)

function saisir(champ, valeur) {
  fireEvent.change(champ, { target: { value: valeur } })
  fireEvent.blur(champ)
}

describe('Vérification de l’adresse e-mail d’une fiche (complément SCRUM-208)', () => {
  it('apprenant : domaine inexistant -> message à côté du champ, qui disparaît quand on corrige', async () => {
    const fetch = serveur({ verifications: { 'claire@gmial.co': { erreur: BLOQUE, suggestion: 'claire@gmail.com' } } })
    render(<PanneauApprenant onFermer={() => {}} onCree={() => {}} />)
    const champ = screen.getByLabelText(/^E-mail/)
    saisir(champ, 'claire@gmial.co')
    expect(await screen.findByText(BLOQUE)).toBeTruthy()
    expect(champ.getAttribute('aria-invalid')).toBe('true')
    expect(champ.value).toBe('claire@gmial.co') // saisie conservée
    expect(verifications(fetch)).toEqual(['claire@gmial.co'])
    // « Vouliez-vous dire … ? » : un clic remplace l'adresse et la revérifie
    fireEvent.click(screen.getByRole('button', { name: 'claire@gmail.com' }))
    expect(champ.value).toBe('claire@gmail.com')
    expect(screen.queryByText(BLOQUE)).toBeNull()
    await waitFor(() => expect(verifications(fetch)).toEqual(['claire@gmial.co', 'claire@gmail.com']))
    expect(screen.queryByText(/Vouliez-vous dire/)).toBeNull()
  })

  it('formateur : faute de frappe sur un domaine existant -> suggestion seule, sans bloquer', async () => {
    serveur({ verifications: { 'marc@gmial.com': { erreur: null, suggestion: 'marc@gmail.com' } } })
    render(<PanneauFormateur onFermer={() => {}} onCree={() => {}} />)
    const champ = screen.getByLabelText(/^E-mail/)
    saisir(champ, 'marc@gmial.com')
    expect((await screen.findByText(/Vouliez-vous dire/)).textContent).toBe('Vouliez-vous dire marc@gmail.com ?')
    expect(champ.getAttribute('aria-invalid')).toBeNull()
  })

  it('sans « @ » ou réseau indisponible : rien n’est affiché ni demandé', async () => {
    const fetch = serveur({ panne: true })
    render(<PanneauFormateur onFermer={() => {}} onCree={() => {}} />)
    const champ = screen.getByLabelText(/^E-mail/)
    saisir(champ, 'marc')
    expect(verifications(fetch)).toEqual([])
    saisir(champ, 'marc@leroy.fr')
    await waitFor(() => expect(verifications(fetch)).toEqual(['marc@leroy.fr']))
    expect(screen.queryByText(/Vouliez-vous dire|n’existe pas/)).toBeNull()
  })

  it('l’enregistrement bloqué par le serveur affiche le message à côté du champ', async () => {
    serveur({ creation: json({ email: [BLOQUE] }, 400) })
    const onCree = vi.fn()
    render(<PanneauFormateur onFermer={() => {}} onCree={onCree} />)
    fireEvent.change(screen.getByLabelText(/^Prénom/), { target: { value: 'Marc' } })
    fireEvent.change(screen.getByLabelText(/^Nom/), { target: { value: 'Garnier' } })
    fireEvent.change(screen.getByLabelText(/^E-mail/), { target: { value: 'marc@gmial.co' } })
    fireEvent.change(screen.getByLabelText(/^Titre ou qualité/), { target: { value: 'Formateur bureautique' } }) // SCRUM-298
    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer' }))
    expect(await screen.findByText(BLOQUE)).toBeTruthy()
    expect(screen.getByLabelText(/^E-mail/).value).toBe('marc@gmial.co')
    expect(onCree).not.toHaveBeenCalled()
  })

  it('entreprise : adresse de l’entreprise et adresse de l’interlocuteur vérifiées', async () => {
    const fetch = serveur({ verifications: {
      'contact@gmial.co': { erreur: BLOQUE, suggestion: null },
      'rh@orange.fe': { erreur: null, suggestion: 'rh@orange.fr' },
    } })
    render(<PanneauEntreprise onFermer={() => {}} onCree={() => {}} />)
    fireEvent.change(document.getElementById('ent-recherche'), { target: { value: 'inconnue' } })
    fireEvent.click(screen.getByRole('button', { name: 'Rechercher' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Saisir l’entreprise manuellement' }))
    const [entreprise, interlocuteur] = screen.getAllByLabelText(/^E-mail/)
    saisir(entreprise, 'contact@gmial.co')
    saisir(interlocuteur, 'rh@orange.fe')
    expect(await screen.findByText(BLOQUE)).toBeTruthy()
    fireEvent.click(await screen.findByRole('button', { name: 'rh@orange.fr' }))
    expect(interlocuteur.value).toBe('rh@orange.fr')
    await waitFor(() => expect(verifications(fetch)).toEqual(['contact@gmial.co', 'rh@orange.fe', 'rh@orange.fr']))
  })
})
