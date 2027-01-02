// The "/* GraphQL */" comment is only a hint for editors and Prettier.
export const typeDefs = /* GraphQL */ `
  scalar Date
  scalar JSON

  type Place {
    cuid: String
    name: String
    isPublic: Boolean
    firstSnapshot: Snapshot
    lastSnapshot: Snapshot
  }

  type YrWeather {
    airTemperature: Float
    windSpeed: Float
    windFromDirection: Float
    windSpeedOfGust: Float
    airPressureAtSeaLevel: Float
    cloudAreaFraction: Float
    dewPointTemperature: Float
    relativeHumidity: Float
    windDirectionCompass: String
  }

  type Snapshot {
    cuid: String
    placeName: String
    date: Date
    temperature: Float
    pressure: Float
    humidity: Float
    image: String
    yrWeather: YrWeather
  }

  type Query {
    places: [Place]
    place(name: String!): Place
    snapshots(
      place: String!
      limit: Int
      from: String
      to: String
    ): [Snapshot]
  }

  interface MutationResponse {
    success: Boolean!
    message: String!
  }

  type AddSnapshotMutationResponse implements MutationResponse {
    success: Boolean!
    message: String!
    snapshot: Snapshot
  }

  type SnapshotMutations {
    add(input: AddSnapshotMutationInput!): AddSnapshotMutationResponse!
  }

  input AddSnapshotMutationInput {
    boxId: String!
    date: Date
    temperature: Float!
    humidity: Float!
    pressure: Float
    image: String
    # How the box is doing. Not typed, so that new box code can send more.
    diagnostics: JSON
  }

  type Mutation {
    snapshots: SnapshotMutations!
    addSnapshot(
      placeCuid: String!
      date: Date
      temperature: Float
      pressure: Float
      humidity: Float
      imageBase64: String
    ): AddSnapshotMutationResponse
  }
`;
