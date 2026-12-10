package resources

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/redshiftserverless"
	rstypes "github.com/aws/aws-sdk-go-v2/service/redshiftserverless/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_redshiftserverless"
)

func newMockRedshiftServerlessNamespace(t *testing.T) (*RedshiftServerlessNamespace,
	*mock_redshiftserverless.MockRedshiftServerlessAPI) {
	ctrl := gomock.NewController(t)
	mockSvc := mock_redshiftserverless.NewMockRedshiftServerlessAPI(ctrl)

	return &RedshiftServerlessNamespace{
		svc:       mockSvc,
		namespace: &rstypes.Namespace{NamespaceName: ptr.String("test-namespace")},
	}, mockSvc
}

func expectGetNamespace(mockSvc *mock_redshiftserverless.MockRedshiftServerlessAPI, status *string) {
	mockSvc.EXPECT().
		GetNamespace(gomock.Any(), &redshiftserverless.GetNamespaceInput{
			NamespaceName: ptr.String("test-namespace"),
		}).
		Return(&redshiftserverless.GetNamespaceOutput{
			Namespace: &rstypes.Namespace{
				NamespaceName:               ptr.String("test-namespace"),
				LakehouseRegistrationStatus: status,
			},
		}, nil)
}

func Test_Mock_RedshiftServerlessNamespace_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	mockSvc := mock_redshiftserverless.NewMockRedshiftServerlessAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().
			ListNamespaces(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&redshiftserverless.ListNamespacesOutput{
				Namespaces: []rstypes.Namespace{{NamespaceName: ptr.String("ns-1")}},
				NextToken:  ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListNamespaces(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&redshiftserverless.ListNamespacesOutput{
				Namespaces: []rstypes.Namespace{{NamespaceName: ptr.String("ns-2")}},
			}, nil),
	)

	lister := &RedshiftServerlessNamespaceLister{svc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("ns-1", resources[0].(*RedshiftServerlessNamespace).String())
	a.Equal("ns-2", resources[1].(*RedshiftServerlessNamespace).String())
}

func Test_Mock_RedshiftServerlessNamespace_Properties(t *testing.T) {
	a := assert.New(t)
	now := time.Now()

	namespace := RedshiftServerlessNamespace{
		namespace: &rstypes.Namespace{
			NamespaceName: ptr.String("test-namespace"),
			CreationDate:  &now,
		},
	}

	props := namespace.Properties()
	a.Equal("test-namespace", props.Get("NamespaceName"))
	a.Equal(now.String(), props.Get("CreationDate"))
}

func Test_Mock_RedshiftServerlessNamespace_Remove_NotRegistered(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, nil)

	mockSvc.EXPECT().
		DeleteNamespace(gomock.Any(), &redshiftserverless.DeleteNamespaceInput{
			NamespaceName: ptr.String("test-namespace"),
		}).
		Return(&redshiftserverless.DeleteNamespaceOutput{}, nil)

	a.Nil(namespace.Remove(context.TODO()))
}

func Test_Mock_RedshiftServerlessNamespace_Remove_DeregistersAndHolds(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, ptr.String("REGISTERED"))

	mockSvc.EXPECT().
		UpdateLakehouseConfiguration(gomock.Any(), &redshiftserverless.UpdateLakehouseConfigurationInput{
			NamespaceName:         ptr.String("test-namespace"),
			LakehouseRegistration: rstypes.LakehouseRegistrationDeregister,
		}).
		Return(&redshiftserverless.UpdateLakehouseConfigurationOutput{}, nil)

	err := namespace.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
	a.EqualError(err, "waiting for lake formation deregistration")
}

func Test_Mock_RedshiftServerlessNamespace_Remove_DeregisterConflictHolds(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, ptr.String("REGISTERED"))

	mockSvc.EXPECT().
		UpdateLakehouseConfiguration(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ConflictException{Message: ptr.String("deregistration in progress")})

	err := namespace.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
}

func Test_Mock_RedshiftServerlessNamespace_Remove_DeregisterError(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, ptr.String("REGISTERED"))

	mockSvc.EXPECT().
		UpdateLakehouseConfiguration(gomock.Any(), gomock.Any()).
		Return(nil, errors.New("access denied"))

	a.EqualError(namespace.Remove(context.TODO()), "access denied")
}

func Test_Mock_RedshiftServerlessNamespace_Remove_HoldsWhileDeregistering(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, ptr.String("DEREGISTERING"))

	mockSvc.EXPECT().
		DeleteNamespace(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ValidationException{
			Message: ptr.String("Please deregister from lakeformation before deleting the namespace: test-namespace"),
		})

	err := namespace.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
}

func Test_Mock_RedshiftServerlessNamespace_Remove_HoldsWhileLakehouseModificationInProgress(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, ptr.String("DEREGISTERED"))

	mockSvc.EXPECT().
		DeleteNamespace(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ValidationException{
			Message: ptr.String("Lakehouse modification is already in progress, please wait before retrying namespace deletion"),
		})

	err := namespace.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.True(errors.As(err, &holdErr))
}

func Test_Mock_RedshiftServerlessNamespace_Remove_OtherValidationError(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	expectGetNamespace(mockSvc, nil)

	mockSvc.EXPECT().
		DeleteNamespace(gomock.Any(), gomock.Any()).
		Return(nil, &rstypes.ValidationException{Message: ptr.String("namespace has an active workgroup")})

	err := namespace.Remove(context.TODO())

	var holdErr liberrors.ErrHoldResource
	a.False(errors.As(err, &holdErr))
	a.Error(err)
}

func Test_Mock_RedshiftServerlessNamespace_Remove_GetNamespaceError(t *testing.T) {
	a := assert.New(t)
	namespace, mockSvc := newMockRedshiftServerlessNamespace(t)

	mockSvc.EXPECT().
		GetNamespace(gomock.Any(), gomock.Any()).
		Return(nil, errors.New("get failed"))

	a.EqualError(namespace.Remove(context.TODO()), "get failed")
}
