// Wire types of the COCONUT reports API (shape from v1 frontend/src/services/coconutService.js:123-150)
// and the shapes the batch submit form works with.

export type Organism = {
  name: string;
  parts: string[];
  locations: { name: string; ecosystems: string[] }[];
};

export type ReportCreate = {
  title: string;
  evidence: string;
  comment: string;
  suggested_changes: {
    new_molecule_data: {
      canonical_smiles: string;
      reference_id: string;
      name: string;
      link: string;
      structural_comments: string;
      references: { doi: string; organisms: Organism[] }[];
    };
  };
};

export type SubmitItem = { segmentId: string; report: ReportCreate };

/** `reportId` is null when COCONUT accepted the batch but sent no id we could read. */
export type SubmitResult =
  | { segmentId: string; ok: true; reportId: string | null }
  | { segmentId: string; ok: false; error: string };

/** One organism as the curator types it: parts and ecosystems are comma-separated. */
export type OrganismDraft = {
  name: string;
  parts: string;
  location: string;
  ecosystems: string;
};

/** Filled once per paper; every structure inherits it. */
export type PaperFields = {
  title: string;
  doi: string;
  evidence: string;
  comment: string;
  organisms: OrganismDraft[];
};

/** Per structure. `comment` and `organism` are overrides: undefined or blank inherits. */
export type StructureFields = {
  name: string;
  comment?: string;
  structuralComments: string;
  organism?: OrganismDraft;
};

/** What the caller hands the form for each accepted structure. */
export type SubmitStructure = {
  segmentId: string;
  /** 1-based number in (page, idx) order, shown as the [nn] tag. */
  n: number;
  smiles: string;
  /** The starting name (coconut/start startName: the paper's name, else "Compound <ID>"). */
  name?: string;
  /** The starting structural comment (a built structure: its scaffold and row). */
  structuralComments?: string;
  /** The URL of the structure's drawing (GET /segments/{id}/depiction); null: none. */
  drawing?: string | null;
  /** A link for the structure (for example its PubChem page). */
  link?: string;
  /** The compound ID printed by the drawing ("8a"); null or absent: none. */
  compound_id?: string | null;
  /** The crop of the paper (GET /segments/{id}/image), shown beside the drawing. */
  cropUrl?: string;
  /** The [nn] numbers of the other structures of the same molecule (duplicatesOf). */
  sameAs?: number[];
  /** The InChIKey of the structure sent ("In COCONUT?"); null or absent: none. */
  inchikey?: string | null;
  /** The curator's mark: false synthetic (starts left out of the send), true natural. */
  natural?: boolean | null;
};
