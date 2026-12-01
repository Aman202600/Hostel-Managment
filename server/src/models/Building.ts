import mongoose, { Schema, Document } from 'mongoose';

export interface IBuilding extends Document {
  name: string;
  createdAt: Date;
  updatedAt: Date;
}

const BuildingSchema = new Schema<IBuilding>(
  {
    name: { type: String, required: true, trim: true },
  },
  { timestamps: true }
);

export const Building = mongoose.model<IBuilding>('Building', BuildingSchema);
