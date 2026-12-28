export type Snapshot = {
    branch: string;
    files: {
        path: string;
        status: string;
        sections: { label: string; text: string; added?: boolean }[];
    }[];
};
