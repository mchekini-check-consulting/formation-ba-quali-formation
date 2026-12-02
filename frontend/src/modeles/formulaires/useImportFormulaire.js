import { useState } from 'react'
import { importerFormulaire } from '../serviceApi'
import { verifierFichierFormulaire } from './reglesImport'

// SCRUM-242 : envoi d'un fichier Word ou Excel au backend, qui renvoie le formulaire détecté sans rien enregistrer
// (RG72) ; `onImporte(resultat)` : { titre, introduction, sections, nombre_questions, nom_fichier }
export function useImportFormulaire(type, onImporte) {
  const [envoi, setEnvoi] = useState(false)
  const [erreur, setErreur] = useState(null)

  async function importer(fichier) {
    const probleme = verifierFichierFormulaire(fichier)
    setErreur(probleme)
    if (probleme) return
    setEnvoi(true)
    try {
      onImporte(await importerFormulaire(type, fichier))
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnvoi(false)
    }
  }

  return { envoi, erreur, importer, effacerErreur: () => setErreur(null) }
}
