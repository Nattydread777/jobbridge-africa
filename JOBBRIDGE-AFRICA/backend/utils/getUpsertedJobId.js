export const getUpsertedJobId = (result) => (
  result?.upsertedId
  || result?.upserted?.[0]?._id
  || Object.values(result?.upsertedIds || {})[0]
  || null
);
