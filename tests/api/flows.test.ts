import request from 'supertest';
import { createApp } from '../../src/app';
import { Review } from '../../src/models/Review';
import { User } from '../../src/models/User';
import { clearTestDb, startTestDb, stopTestDb } from '../helpers/db';

// End-to-end journeys through HTTP only: users and tokens come from /auth, not from test helpers.

const app = createApp();

beforeAll(async () => {
  await startTestDb();
  await Promise.all([User.init(), Review.init()]); // unique indexes
});
afterEach(clearTestDb);
afterAll(stopTestDb);

const movieBody = { title: 'The Matrix', releaseYear: 1999, genre: ['sci-fi'], director: 'Wachowski' };

async function register(name: string) {
  const res = await request(app)
    .post('/auth/register')
    .send({ username: name, email: `${name}@test.io`, password: 'password123' })
    .expect(201);
  return { id: res.body.user.id as string, auth: `Bearer ${res.body.token as string}` };
}

async function login(name: string) {
  const res = await request(app)
    .post('/auth/login')
    .send({ email: `${name}@test.io`, password: 'password123' })
    .expect(200);
  return `Bearer ${res.body.token as string}`;
}

describe('full API flows', () => {
  it('register -> create movie -> review -> rating shows -> delete cascade', async () => {
    const owner = await register('owner');
    const critic = await register('critic');

    // Log in again, so the login token is proven to work on protected routes too.
    const ownerAuth = await login('owner');
    const criticAuth = await login('critic');

    const movie = await request(app).post('/movies').set('Authorization', ownerAuth).send(movieBody).expect(201);
    expect(movie.body.createdBy).toBe(owner.id);
    const movieUrl = `/movies/${movie.body.id as string}`;

    const review = await request(app)
      .post(`${movieUrl}/reviews`)
      .set('Authorization', criticAuth)
      .send({ rating: 8, text: 'Great' })
      .expect(201);
    expect(review.body).toMatchObject({ movie: movie.body.id, createdBy: critic.id });
    const reviewUrl = `/reviews/${review.body.id as string}`;

    // Reads are public.
    const detail = await request(app).get(movieUrl).expect(200);
    expect(detail.body).toMatchObject({ averageRating: 8, reviewCount: 1 });
    const found = await request(app).get('/movies?title=matrix').expect(200);
    expect(found.body.data).toEqual([expect.objectContaining({ averageRating: 8, reviewCount: 1 })]);
    await request(app).get(reviewUrl).expect(200);

    await request(app).delete(movieUrl).set('Authorization', ownerAuth).expect(204);

    await request(app).get(movieUrl).expect(404);
    await request(app).get(`${movieUrl}/reviews`).expect(404);
    await request(app).get(reviewUrl).expect(404);
    expect((await request(app).get('/movies')).body.total).toBe(0);
  });

  it('enforces ownership, one review per user, and moderation by the movie owner', async () => {
    const owner = await register('owner');
    const critic = await register('critic');
    const stranger = await register('stranger');

    const movie = await request(app).post('/movies').set('Authorization', owner.auth).send(movieBody).expect(201);
    const movieUrl = `/movies/${movie.body.id as string}`;
    const post = () =>
      request(app).post(`${movieUrl}/reviews`).set('Authorization', critic.auth).send({ rating: 2, text: 'Meh' });

    const review = await post().expect(201);
    const reviewUrl = `/reviews/${review.body.id as string}`;
    await post().expect(409);

    await request(app).put(movieUrl).send({ title: 'x' }).expect(401);
    await request(app).put(movieUrl).set('Authorization', stranger.auth).send({ title: 'x' }).expect(403);
    await request(app).delete(movieUrl).set('Authorization', stranger.auth).expect(403);
    await request(app).delete(reviewUrl).set('Authorization', stranger.auth).expect(403);
    await request(app).put(reviewUrl).set('Authorization', owner.auth).send({ rating: 10 }).expect(403);

    // The movie owner may remove a review on their movie; the stats follow.
    await request(app).delete(reviewUrl).set('Authorization', owner.auth).expect(204);
    expect((await request(app).get(movieUrl)).body).toMatchObject({ averageRating: null, reviewCount: 0 });

    // The slot is free again for the same user.
    await post().expect(201);
  });
});
