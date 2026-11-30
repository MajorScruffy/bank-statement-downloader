export type AccountType =
  | "Checking"
  | "Savings"
  | "CreditCard"
  | "Loan"
  | "Investment";

export type Profile = {
  /** Session ID */
  sessionId: string;

  /** Profile ID */
  profileId: string;

  /** Profile name */
  profileName: string;
};

export type Account = {
  /** Profile this account belongs to */
  profile: Profile;

  /** Account ID */
  accountId: string;

  /** Account name */
  accountName: string;

  /** The last 4 digits of the account number (last 5 for American Express) */
  accountMask: string;

  /** Account type */
  accountType: AccountType;

  /** BMO statement-reference account code; falls back to the category code */
  statementAcctType?: string;

  /** Bank page where this account's statements can be viewed */
  statementUrl?: string;
};

export type Statement = {
  /** The account this statement belongs to */
  account: Account;

  /** Statement ID */
  statementId: string;

  /** Statement date (ISO 8601 string format) */
  statementDate: string;
};

/** A non-statement document from the bank's document archive. */
export type BankDocument = {
  /** Opaque ID used by the bank to serve the PDF */
  documentId: string;

  /** Human-readable document title */
  documentName: string;

  /** Bank's document category, such as Profile or Bank Accounts */
  documentCategory: string;

  /** ISO 8601 creation date */
  documentDate: string;

  /** Account number as supplied by the bank; use only the trailing digits in filenames */
  accountNumber?: string;
};

/** Bank identifier. This should be a unique string for each bank. Example, 'chase' for Chase bank. */
export declare const bankId: string;

/** Bank name. The human-readable name of the bank. Example, 'Chase' for Chase bank. */
export declare const bankName: string;

/** Get the current session ID */
export declare function getSessionId(): string;

/**
 * Get the current profile. The extension also uses this as the common
 * authenticated-session check: a session id alone can exist while signed out.
 */
export declare function getProfile(sessionId: string): Promise<Profile>;

/** Get accounts for the bank */
export declare function getAccounts(profile: Profile): Promise<Account[]>;

/** Get statements for an account */
export declare function getStatements(account: Account): Promise<Statement[]>;

/** Download a statement */
export declare function downloadStatement(statement: Statement): Promise<Blob>;

/** List non-statement documents. Banks without an archive may omit this. */
export declare const getDocuments: (() => Promise<BankDocument[]>) | undefined;

/** Download a non-statement document. Banks without an archive may omit this. */
export declare const downloadDocument: ((document: BankDocument) => Promise<Blob>) | undefined;
