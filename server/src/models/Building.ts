import mongoose, { Schema, Document, Types } from 'mongoose';

export interface IBuilding extends Document {
  name: string;
  ownerId?: Types.ObjectId | null;
  memberIds?: Types.ObjectId[];
  createdAt: Date;
  updatedAt: Date;
}

const BuildingSchema = new Schema<IBuilding>(
  {
    name: { type: String, required: true, trim: true },
    ownerId: { type: Schema.Types.ObjectId, ref: 'Warden', index: true },
    memberIds: { type: [Schema.Types.ObjectId], ref: 'Warden', default: [], index: true },
  },
  { timestamps: true }
);

export const Building =
  (mongoose.models.Building as mongoose.Model<IBuilding> | undefined) ||
  mongoose.model<IBuilding>('Building', BuildingSchema);
