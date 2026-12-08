export const PARTICIPANT_UNDERTAKING_VERSION = "2026-12-08";
export const PARTICIPANT_UNDERTAKING_SHA256 = "918b9f5481a5092e4fc947ecbfa3d5baf0286c86d232207997b9fc6c97d4c137";
export const PARTICIPANT_UNDERTAKING_PDF = "/documents/participant-data-undertaking-2026-12-08.pdf";

/** Verbatim wording of the supplied final PDF, with presentation line breaks removed. */
export const PARTICIPANT_UNDERTAKING = {
  title: "PARTICIPANT DATA USE & CONFIDENTIALITY UNDERTAKING",
  subtitle: "ATF AI Challenge",
  introduction: [
    'You are being given access to data provided by a partner organisation ("the Partner") so that your team can build a solution to the Partner’s brief. The Partner has trusted the ATF AI Challenge with this data. As a condition of accessing it, you agree to the terms below.',
    'We ask you to take this Undertaking seriously not because we want to police you, but because a Partner’s trust in the Challenge — and the next team’s chance to work with real data — depends on it.',
    'Only participants aged 18 or over may access Partner data. Please read the terms below — they are short and they matter.',
  ],
  notice: 'TAKE NOTE THAT THE PARTNER’S DATA BELONGS EXCLUSIVELY TO THE PARTNER AND, ACCORDINGLY, YOU UNDERTAKE AS FOLLOWS:',
  sections: [
    { title: '1. Use it only for your brief', text: 'You shall use the Partner’s data (the “Data”) only to build, test, and demonstrate your team’s solution to that Partner’s brief within the Challenge. You shall not use it for anything else — not for another project, not for personal use, not for any other brief.' },
    { title: '2. Keep it confidential', text: 'You shall treat the Data, and anything you learn from it, as confidential. You shall not share it or discuss its contents with anyone outside your assigned team and the ATF staff supporting you.' },
    { title: '3. Do not share, publish, or upload it', text: 'You shall not redistribute the Data, post it anywhere public, or include it in your Submission or in any code you open-source. Your “Submission” means the code and materials your team submits to ATF through the Challenge platform. Your solution’s code will be published openly under the Apache 2.0 licence — the Partner’s Data must never be part of what is published. You shall keep the Data out of your public repositories and your Submission.' },
    { title: '4. Do not keep it', text: 'You shall return or securely delete the Data in your possession, together with anything derived from it, when the Challenge cycle in which your team takes part (the “Challenge Cycle”) ends or, if earlier, within five (5) business days of being instructed to do so by ATF or the Partner. You shall confirm to ATF in writing that you have done so.' },
    { title: '5. It stays the Partner’s', text: 'The Data, and anything you produce by processing it, remain the Partner’s property. Building your solution does not give you or any member of your team any ownership of, or right to reuse, the Partner’s Data.' },
    { title: '6. Extra care with personal data', text: 'TAKE EXTRA CARE. If the Data includes information about real people, you shall not try to identify, contact, or connect with any individual mentioned or referred to in it. You shall strictly follow all handling instructions that accompany the Data. You shall tell ATF immediately, and in any event within 24 hours, if you know or have reason to believe that the Data has been lost or exposed, or accessed by anyone who should not have it, or that Data you were told is anonymised or synthetic allows any real person to be identified, using the contact details in Section 10.' },
    { title: '7. Keep it secure', text: 'You shall store and handle the Data with reasonable care. You shall store, use, and work with the Data only on your own protected accounts and devices and on the services ATF provides for the Challenge. You shall not upload or leave the Data on any shared or public machine, and you shall not copy it to any other service. In particular, you shall not paste, upload, or submit the Data to any AI tool, chatbot, or API other than those ATF provides or approves for the Challenge.' },
    { title: '8. If you break this undertaking', text: 'The Partner retains all rights in the Data. Misusing the Data in any manner is a serious matter and a breach of this Undertaking. It may lead to your removal from the Challenge, disqualification of your team, and forfeiture of any prize or opportunity. Providing false information to ATF, including about your age, is also a breach of this Undertaking. The Partner may also take legal action against you.' },
    { title: '9. How long this Undertaking lasts', text: 'This Undertaking binds you from the date you accept it. Your duty of confidentiality continues until two (2) years after the end of the Challenge Cycle. Your obligations not to identify or contact individuals in the Data and not to keep or use any personal data, and Section 5, continue without time limit.' },
    { title: '10. How to contact ATF', text: 'You shall send any notice, report, confirmation, or concern under this Undertaking — including any report under Section 6 — to ATF at data@africantechnologyforum.org or through the reporting form on the Challenge platform. For an urgent report under Section 6, you should also alert your Country Lead. A message sent only through WhatsApp or another messaging app does not count as notice under this Undertaking.' },
  ],
  acceptance: 'By clicking “I Accept” below, you confirm that you are 18 years of age or older, that all information you have provided to ATF in connection with the Challenge (including your date of birth) is true and accurate, and that you have fully read and agree to abide by all the terms of this Undertaking.',
  record: 'Accepted electronically within the ATF AI Challenge platform. Your name, the date and time of acceptance, and the brief to which it relates are recorded automatically.',
} as const;

export interface ParticipantBriefUndertakingStatus {
  required: boolean;
  documentVersion: string;
  documentSha256: string;
  pdfPath: string;
  assignment: { id: string; teamId: string; teamName: string; briefId: string; briefTitle: string } | null;
  acceptedAt: string | null;
}
