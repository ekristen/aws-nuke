package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/unique"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_assurance"
)

const (
	testAssuranceConnectionID1 = "11111111-2222-3333-4444-555555555555"
	testAssuranceConnectionID2 = "66666666-7777-8888-9999-000000000000"
	testAssuranceSourceURI     = "s3://example-bucket/evidence/"
)

func Test_Mock_AssuranceEnvironmentConnection_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)
	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)

	gomock.InOrder(
		expectAssuranceEnvironments(mockSvc,
			testAssuranceEnv(testAssuranceEnvARN1, "env-1"),
			testAssuranceEnv(testAssuranceEnvARN2, "env-2"),
		),
		mockSvc.EXPECT().
			ListEnvironmentConnections(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentConnectionsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentConnectionsOutput{
				Items: []assurancetypes.EnvironmentConnectionSummary{
					{
						ConnectionType: assurancetypes.ConnectionTypeS3,
						Status:         assurancetypes.ConnectionStatusActive,
						CreatedAt:      &created,
						S3: &assurancetypes.S3ConnectionDetails{
							SourceUri:           ptr.String(testAssuranceSourceURI),
							ExpectedBucketOwner: ptr.String("012345678901"),
						},
					},
				},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListEnvironmentConnections(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentConnectionsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
				NextToken:      ptr.String("page-2"),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentConnectionsOutput{
				Items: []assurancetypes.EnvironmentConnectionSummary{
					{
						ConnectionId:   ptr.String(testAssuranceConnectionID1),
						ConnectionType: assurancetypes.ConnectionTypeGithub,
						Status:         assurancetypes.ConnectionStatusPending,
						Github:         &assurancetypes.GitHubConnectionDetails{Account: ptr.String("example-org")},
					},
				},
			}, nil),
		mockSvc.EXPECT().
			ListEnvironmentConnections(gomock.Any(), gomock.Eq(&assurance.ListEnvironmentConnectionsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN2),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListEnvironmentConnectionsOutput{
				Items: []assurancetypes.EnvironmentConnectionSummary{
					{
						ConnectionId:   ptr.String(testAssuranceConnectionID2),
						ConnectionType: assurancetypes.ConnectionTypeSharepoint,
						Status:         assurancetypes.ConnectionStatusActive,
						Sharepoint: &assurancetypes.SharePointConnectionDetails{
							TenantId: ptr.String("tenant-1"),
						},
					},
				},
			}, nil),
	)

	lister := &AssuranceEnvironmentConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 3)

	s3 := resources[0].(*AssuranceEnvironmentConnection)
	a.Nil(s3.ID)
	a.Equal(assurancetypes.ConnectionTypeS3, s3.Type)
	a.Equal(assurancetypes.ConnectionStatusActive, s3.Status)
	a.Equal(testAssuranceSourceURI, *s3.SourceURI)
	a.Equal(created, *s3.CreatedAt)
	a.Equal(testAssuranceEnvARN1, *s3.EnvironmentARN)
	a.Equal("env-1", *s3.EnvironmentName)

	github := resources[1].(*AssuranceEnvironmentConnection)
	a.Equal(testAssuranceConnectionID1, *github.ID)
	a.Equal(assurancetypes.ConnectionStatusPending, github.Status)
	a.Equal("example-org", *github.GitHubAccount)

	sharepoint := resources[2].(*AssuranceEnvironmentConnection)
	a.Equal(testAssuranceConnectionID2, *sharepoint.ID)
	a.Equal("tenant-1", *sharepoint.SharePointTenantID)
	a.Equal(testAssuranceEnvARN2, *sharepoint.EnvironmentARN)

	// Connections without an ID still have distinct keys.
	a.NotEqual(*unique.FromStruct(s3), *unique.FromStruct(&AssuranceEnvironmentConnection{
		Type:           assurancetypes.ConnectionTypeS3,
		SourceURI:      ptr.String("s3://example-bucket/other/"),
		EnvironmentARN: ptr.String(testAssuranceEnvARN1),
	}))
}

func Test_Mock_AssuranceEnvironmentConnection_ListParentNotFound(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	gomock.InOrder(
		expectAssuranceEnvironments(mockSvc,
			testAssuranceEnv(testAssuranceEnvARN1, "env-1"),
			testAssuranceEnv(testAssuranceEnvARN2, "env-2"),
		),
		mockSvc.EXPECT().
			ListEnvironmentConnections(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
		mockSvc.EXPECT().
			ListEnvironmentConnections(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&assurance.ListEnvironmentConnectionsOutput{
				Items: []assurancetypes.EnvironmentConnectionSummary{
					{
						ConnectionId:   ptr.String(testAssuranceConnectionID1),
						ConnectionType: assurancetypes.ConnectionTypeGithub,
					},
				},
			}, nil),
	)

	lister := &AssuranceEnvironmentConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Equal(testAssuranceEnvARN2, *resources[0].(*AssuranceEnvironmentConnection).EnvironmentARN)
}

func Test_Mock_AssuranceEnvironmentConnection_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	lister := &AssuranceEnvironmentConnectionLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AssuranceEnvironmentConnection_ListError(t *testing.T) {
	cases := []struct {
		name   string
		expect func(mockSvc *mock_assurance.MockAssuranceAPI)
	}{
		{
			name: "environments",
			expect: func(mockSvc *mock_assurance.MockAssuranceAPI) {
				mockSvc.EXPECT().
					ListEnvironments(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied)
			},
		},
		{
			name: "connections",
			expect: func(mockSvc *mock_assurance.MockAssuranceAPI) {
				expectAssuranceEnvironments(mockSvc, testAssuranceEnv(testAssuranceEnvARN1, "env-1"))
				mockSvc.EXPECT().
					ListEnvironmentConnections(gomock.Any(), gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied)
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)
			c.expect(mockSvc)

			lister := &AssuranceEnvironmentConnectionLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), assuranceTestOpts)
			a.ErrorIs(err, testAssuranceDenied)
			a.Nil(resources)
		})
	}
}

func Test_Mock_AssuranceEnvironmentConnection_Properties(t *testing.T) {
	a := assert.New(t)

	created := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	connection := &AssuranceEnvironmentConnection{
		ID:              ptr.String(testAssuranceConnectionID1),
		Type:            assurancetypes.ConnectionTypeGithub,
		Status:          assurancetypes.ConnectionStatusActive,
		GitHubAccount:   ptr.String("example-org"),
		CreatedAt:       &created,
		EnvironmentARN:  ptr.String(testAssuranceEnvARN1),
		EnvironmentName: ptr.String("env-1"),
	}

	props := connection.Properties()

	a.Equal(testAssuranceConnectionID1, props.Get("ID"))
	a.Equal("github", props.Get("Type"))
	a.Equal("ACTIVE", props.Get("Status"))
	a.Equal("example-org", props.Get("GitHubAccount"))
	a.Equal(created.Format(time.RFC3339), props.Get("CreatedAt"))
	a.Equal(testAssuranceEnvARN1, props.Get("EnvironmentARN"))
	a.Equal("env-1", props.Get("EnvironmentName"))
}

func Test_Mock_AssuranceEnvironmentConnection_String(t *testing.T) {
	cases := []struct {
		name       string
		connection *AssuranceEnvironmentConnection
		want       string
	}{
		{
			name: "id",
			connection: &AssuranceEnvironmentConnection{
				ID:            ptr.String(testAssuranceConnectionID1),
				GitHubAccount: ptr.String("example-org"),
			},
			want: testAssuranceConnectionID1,
		},
		{
			name:       "s3",
			connection: &AssuranceEnvironmentConnection{SourceURI: ptr.String(testAssuranceSourceURI)},
			want:       testAssuranceSourceURI,
		},
		{
			name:       "github",
			connection: &AssuranceEnvironmentConnection{GitHubAccount: ptr.String("example-org")},
			want:       "example-org",
		},
		{
			name:       "sharepoint",
			connection: &AssuranceEnvironmentConnection{SharePointTenantID: ptr.String("tenant-1")},
			want:       "tenant-1",
		},
		{
			name:       "type only",
			connection: &AssuranceEnvironmentConnection{Type: assurancetypes.ConnectionTypeS3},
			want:       "s3",
		},
		{
			name:       "empty",
			connection: &AssuranceEnvironmentConnection{},
			want:       "",
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			assert.Equal(t, c.want, c.connection.String())
		})
	}
}

func Test_Mock_AssuranceEnvironmentConnection_Remove(t *testing.T) {
	cases := []struct {
		name       string
		connection *AssuranceEnvironmentConnection
		want       *assurance.DeleteEnvironmentConnectionInput
	}{
		{
			name: "by id",
			connection: &AssuranceEnvironmentConnection{
				ID:            ptr.String(testAssuranceConnectionID1),
				Type:          assurancetypes.ConnectionTypeGithub,
				GitHubAccount: ptr.String("example-org"),
			},
			want: &assurance.DeleteEnvironmentConnectionInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				ConnectionId:   ptr.String(testAssuranceConnectionID1),
			},
		},
		{
			name: "s3",
			connection: &AssuranceEnvironmentConnection{
				Type:      assurancetypes.ConnectionTypeS3,
				SourceURI: ptr.String(testAssuranceSourceURI),
			},
			want: &assurance.DeleteEnvironmentConnectionInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				ProviderConfig: &assurancetypes.ConnectionProviderKeyMemberS3{
					Value: assurancetypes.S3ConnectionKey{SourceUri: ptr.String(testAssuranceSourceURI)},
				},
			},
		},
		{
			name: "github without id",
			connection: &AssuranceEnvironmentConnection{
				Type:          assurancetypes.ConnectionTypeGithub,
				GitHubAccount: ptr.String("example-org"),
			},
			want: &assurance.DeleteEnvironmentConnectionInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				ProviderConfig: &assurancetypes.ConnectionProviderKeyMemberGithub{
					Value: assurancetypes.GitHubConnectionKey{Account: ptr.String("example-org")},
				},
			},
		},
		{
			name: "sharepoint without id",
			connection: &AssuranceEnvironmentConnection{
				Type:               assurancetypes.ConnectionTypeSharepoint,
				SharePointTenantID: ptr.String("tenant-1"),
			},
			want: &assurance.DeleteEnvironmentConnectionInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				ProviderConfig: &assurancetypes.ConnectionProviderKeyMemberSharepoint{
					Value: assurancetypes.SharePointConnectionKey{TenantId: ptr.String("tenant-1")},
				},
			},
		},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			mockSvc.EXPECT().
				DeleteEnvironmentConnection(gomock.Any(), gomock.Eq(c.want)).
				Return(&assurance.DeleteEnvironmentConnectionOutput{}, nil)

			c.connection.svc = mockSvc
			c.connection.EnvironmentARN = ptr.String(testAssuranceEnvARN1)

			a.Nil(c.connection.Remove(context.TODO()))
		})
	}
}

func Test_Mock_AssuranceEnvironmentConnection_RemoveUnidentified(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: a connection that can't be identified must not be deleted by a guess.
	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	connection := &AssuranceEnvironmentConnection{
		svc:            mockSvc,
		Type:           assurancetypes.ConnectionTypeS3,
		EnvironmentARN: ptr.String(testAssuranceEnvARN1),
	}

	err := connection.Remove(context.TODO())
	a.EqualError(err, "connection has neither an ID nor a source to delete it by")

	// libnuke has already failed the item with that error. Nil lets its listing keep it failed while the connection
	// is listed.
	a.Nil(connection.HandleWait(context.TODO()))
}

func Test_Mock_AssuranceEnvironmentConnection_RemoveErrors(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
		wantErr   bool
	}{
		{name: "parent gone", deleteErr: testAssuranceNotFound},
		{name: "error", deleteErr: testAssuranceDenied, wantErr: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			mockSvc.EXPECT().
				DeleteEnvironmentConnection(gomock.Any(), gomock.Any()).
				Return(nil, c.deleteErr)

			connection := &AssuranceEnvironmentConnection{
				svc:            mockSvc,
				ID:             ptr.String(testAssuranceConnectionID1),
				EnvironmentARN: ptr.String(testAssuranceEnvARN1),
			}

			err := connection.Remove(context.TODO())
			if !c.wantErr {
				a.Nil(err)
				a.Nil(connection.HandleWait(context.TODO()))
				return
			}

			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, c.deleteErr)
			a.False(errors.As(err, &hold))

			// The item is already failed with the delete's error. Nil lets libnuke's listing keep it failed while
			// the connection is listed, or mark it finished if it is gone.
			a.Nil(connection.HandleWait(context.TODO()))
		})
	}
}

// The delete succeeds even for a connection that doesn't exist, so a connection that is still listed after
// assuranceMaxWaitPolls checks fails and its delete is started again, at most assuranceMaxDeleteAttempts times.
// After that Remove keeps failing the item, and HandleWait returns nil so libnuke's listing decides whether it is
// gone.
func Test_Mock_AssuranceEnvironmentConnection_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	mockSvc.EXPECT().
		DeleteEnvironmentConnection(gomock.Any(), gomock.Any()).
		Return(&assurance.DeleteEnvironmentConnectionOutput{}, nil).
		Times(assuranceMaxDeleteAttempts)

	connection := &AssuranceEnvironmentConnection{
		svc:            mockSvc,
		ID:             ptr.String(testAssuranceConnectionID1),
		EnvironmentARN: ptr.String(testAssuranceEnvARN1),
	}

	var wait liberrors.ErrWaitResource

	for range assuranceMaxDeleteAttempts {
		a.NoError(connection.Remove(context.TODO()))

		// Nil lets libnuke's listing decide whether the connection is gone.
		for range assuranceMaxWaitPolls {
			a.NoError(connection.HandleWait(context.TODO()))
		}

		err := connection.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("environment connection still exists %d checks", assuranceMaxWaitPolls))
		a.False(errors.As(err, &wait))
	}

	// No further delete: DeleteEnvironmentConnection has no calls left.
	capMsg := fmt.Sprintf("environment connection deletion did not complete after %d attempts",
		assuranceMaxDeleteAttempts)

	for range 2 {
		a.EqualError(connection.Remove(context.TODO()), capMsg)
		a.NoError(connection.HandleWait(context.TODO()))
	}
}
