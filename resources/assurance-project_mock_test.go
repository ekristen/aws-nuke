package resources

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/assurance"
	assurancetypes "github.com/aws/aws-sdk-go-v2/service/assurance/types"

	liberrors "github.com/ekristen/libnuke/pkg/errors"
	"github.com/ekristen/libnuke/pkg/unique"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_assurance"
)

func Test_Mock_AssuranceProject_List(t *testing.T) {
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
			ListProjects(gomock.Any(), gomock.Eq(&assurance.ListProjectsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListProjectsOutput{
				Projects:  []assurancetypes.ProjectSummary{{Project: ptr.String("project-1")}},
				NextToken: ptr.String("page-2"),
			}, nil),
		mockSvc.EXPECT().
			ListProjects(gomock.Any(), gomock.Eq(&assurance.ListProjectsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN1),
				MaxResults:     ptr.Int32(1000),
				NextToken:      ptr.String("page-2"),
			}), gomock.Any()).
			Return(&assurance.ListProjectsOutput{
				Projects: []assurancetypes.ProjectSummary{{Project: ptr.String("project-2")}},
			}, nil),
		mockSvc.EXPECT().
			ListProjects(gomock.Any(), gomock.Eq(&assurance.ListProjectsInput{
				EnvironmentArn: ptr.String(testAssuranceEnvARN2),
				MaxResults:     ptr.Int32(1000),
			}), gomock.Any()).
			Return(&assurance.ListProjectsOutput{
				Projects: []assurancetypes.ProjectSummary{{Project: ptr.String("project-1")}},
			}, nil),
	)

	lister := &AssuranceProjectLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 3)

	first := resources[0].(*AssuranceProject)
	a.Equal("project-1", *first.Name)
	a.Equal(testAssuranceEnvARN1, *first.EnvironmentARN)
	a.Equal("env-1", *first.EnvironmentName)

	a.Equal("project-2", *resources[1].(*AssuranceProject).Name)

	third := resources[2].(*AssuranceProject)
	a.Equal("project-1", *third.Name)
	a.Equal(testAssuranceEnvARN2, *third.EnvironmentARN)

	// Projects with the same name in different environments are different resources.
	a.NotEqual(*unique.FromStruct(first), *unique.FromStruct(third))
}

// An environment deleted between the two listings has no projects left, so it is skipped rather than failing
// the listing of every other environment.
func Test_Mock_AssuranceProject_ListParentNotFound(t *testing.T) {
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
			ListProjects(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
		mockSvc.EXPECT().
			ListProjects(gomock.Any(), gomock.Any(), gomock.Any()).
			Return(&assurance.ListProjectsOutput{
				Projects: []assurancetypes.ProjectSummary{{Project: ptr.String("project-1")}},
			}, nil),
	)

	lister := &AssuranceProjectLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceTestOpts)
	a.Nil(err)
	a.Len(resources, 1)
	a.Equal(testAssuranceEnvARN2, *resources[0].(*AssuranceProject).EnvironmentARN)
}

func Test_Mock_AssuranceProject_ListUnsupportedRegion(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	// No expectations: any API call fails the test.
	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	lister := &AssuranceProjectLister{
		svc: mockSvc,
	}

	resources, err := lister.List(context.TODO(), assuranceUnsupportedOpts)
	a.Nil(err)
	a.Empty(resources)
}

func Test_Mock_AssuranceProject_ListError(t *testing.T) {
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
			name: "projects",
			expect: func(mockSvc *mock_assurance.MockAssuranceAPI) {
				expectAssuranceEnvironments(mockSvc, testAssuranceEnv(testAssuranceEnvARN1, "env-1"))
				mockSvc.EXPECT().
					ListProjects(gomock.Any(), gomock.Any(), gomock.Any()).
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

			lister := &AssuranceProjectLister{
				svc: mockSvc,
			}

			resources, err := lister.List(context.TODO(), assuranceTestOpts)
			a.ErrorIs(err, testAssuranceDenied)
			a.Nil(resources)
		})
	}
}

func Test_Mock_AssuranceProject_Properties(t *testing.T) {
	a := assert.New(t)

	project := &AssuranceProject{
		Name:            ptr.String("project-1"),
		EnvironmentARN:  ptr.String(testAssuranceEnvARN1),
		EnvironmentName: ptr.String("env-1"),
	}

	props := project.Properties()

	a.Equal("project-1", props.Get("Name"))
	a.Equal(testAssuranceEnvARN1, props.Get("EnvironmentARN"))
	a.Equal("env-1", props.Get("EnvironmentName"))
	a.Equal("project-1", project.String())

	a.Equal("", (&AssuranceProject{}).String())
}

func Test_Mock_AssuranceProject_Remove(t *testing.T) {
	cases := []struct {
		name      string
		deleteErr error
		wantErr   bool
	}{
		{name: "accepted"},
		{name: "already gone", deleteErr: testAssuranceNotFound},
		{name: "error", deleteErr: testAssuranceDenied, wantErr: true},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.DeleteProjectOutput
			if c.deleteErr == nil {
				out = &assurance.DeleteProjectOutput{Message: ptr.String("deleted")}
			}

			mockSvc.EXPECT().
				DeleteProject(gomock.Any(), gomock.Eq(&assurance.DeleteProjectInput{
					EnvironmentArn: ptr.String(testAssuranceEnvARN1),
					Project:        ptr.String("project-1"),
				})).
				Return(out, c.deleteErr)

			project := &AssuranceProject{
				svc:            mockSvc,
				Name:           ptr.String("project-1"),
				EnvironmentARN: ptr.String(testAssuranceEnvARN1),
			}

			err := project.Remove(context.TODO())
			if !c.wantErr {
				a.Nil(err)
				return
			}

			var hold liberrors.ErrHoldResource
			a.ErrorIs(err, c.deleteErr)
			a.False(errors.As(err, &hold))
		})
	}
}

// After a failed delete, HandleWait still looks the project up. If it is gone, nil lets libnuke list it again and
// mark the item finished; otherwise the delete's error stays the item's reason.
func Test_Mock_AssuranceProject_RemoveErrorHandleWait(t *testing.T) {
	cases := []struct {
		name    string
		getOut  *assurance.GetProjectOutput
		getErr  error
		wantNil bool
	}{
		{name: "still exists", getOut: &assurance.GetProjectOutput{Project: ptr.String("project-1")}},
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteProject(gomock.Any(), gomock.Any()).
					Return(nil, testAssuranceDenied),
				mockSvc.EXPECT().
					GetProject(gomock.Any(), gomock.Any()).
					Return(c.getOut, c.getErr),
			)

			project := &AssuranceProject{
				svc:            mockSvc,
				Name:           ptr.String("project-1"),
				EnvironmentARN: ptr.String(testAssuranceEnvARN1),
			}

			a.ErrorIs(project.Remove(context.TODO()), testAssuranceDenied)

			err := project.HandleWait(context.TODO())
			if c.wantNil {
				a.Nil(err)
				return
			}

			var wait liberrors.ErrWaitResource
			a.ErrorIs(err, testAssuranceDenied)
			a.False(errors.As(err, &wait))
		})
	}
}

func Test_Mock_AssuranceProject_HandleWait(t *testing.T) {
	cases := []struct {
		name     string
		getErr   error
		wantNil  bool
		wantWait bool
	}{
		{name: "gone", getErr: testAssuranceNotFound, wantNil: true},
		{name: "still exists", wantWait: true},
		{name: "lookup error", getErr: testAssuranceThrottle},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			a := assert.New(t)
			ctrl := gomock.NewController(t)
			defer ctrl.Finish()

			mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

			var out *assurance.GetProjectOutput
			if c.getErr == nil {
				out = &assurance.GetProjectOutput{Project: ptr.String("project-1")}
			}

			gomock.InOrder(
				mockSvc.EXPECT().
					DeleteProject(gomock.Any(), gomock.Any()).
					Return(&assurance.DeleteProjectOutput{}, nil),
				mockSvc.EXPECT().
					GetProject(gomock.Any(), gomock.Eq(&assurance.GetProjectInput{
						EnvironmentArn: ptr.String(testAssuranceEnvARN1),
						Project:        ptr.String("project-1"),
					})).
					Return(out, c.getErr),
			)

			project := &AssuranceProject{
				svc:            mockSvc,
				Name:           ptr.String("project-1"),
				EnvironmentARN: ptr.String(testAssuranceEnvARN1),
			}

			a.NoError(project.Remove(context.TODO()))
			err := project.HandleWait(context.TODO())

			var wait liberrors.ErrWaitResource
			switch {
			case c.wantNil:
				a.Nil(err)
			case c.wantWait:
				a.True(errors.As(err, &wait))
			default:
				a.ErrorIs(err, c.getErr)
				a.False(errors.As(err, &wait))
			}
		})
	}
}

// A project that is still there after assuranceMaxWaitPolls checks fails, so its delete is started again, at most
// assuranceMaxDeleteAttempts times. After that Remove and HandleWait return the same plain error while the project
// exists, and a project that is gone by a later check still ends finished.
func Test_Mock_AssuranceProject_DeleteCapped(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_assurance.NewMockAssuranceAPI(ctrl)

	project := &AssuranceProject{
		svc:            mockSvc,
		Name:           ptr.String("project-1"),
		EnvironmentARN: ptr.String(testAssuranceEnvARN1),
	}

	exists := &assurance.GetProjectOutput{Project: ptr.String("project-1")}

	var wait liberrors.ErrWaitResource

	for range assuranceMaxDeleteAttempts {
		mockSvc.EXPECT().
			DeleteProject(gomock.Any(), gomock.Any()).
			Return(&assurance.DeleteProjectOutput{}, nil)
		mockSvc.EXPECT().
			GetProject(gomock.Any(), gomock.Any()).
			Return(exists, nil).
			Times(assuranceMaxWaitPolls + 1)

		a.NoError(project.Remove(context.TODO()))

		for range assuranceMaxWaitPolls {
			a.True(errors.As(project.HandleWait(context.TODO()), &wait))
		}

		err := project.HandleWait(context.TODO())
		a.ErrorContains(err, fmt.Sprintf("project still exists %d checks", assuranceMaxWaitPolls))
		a.False(errors.As(err, &wait))
	}

	// No further delete: DeleteProject has no expectation left.
	gomock.InOrder(
		mockSvc.EXPECT().
			GetProject(gomock.Any(), gomock.Any()).
			Return(exists, nil),
		mockSvc.EXPECT().
			GetProject(gomock.Any(), gomock.Any()).
			Return(nil, testAssuranceNotFound),
	)

	capMsg := fmt.Sprintf("project deletion did not complete after %d attempts", assuranceMaxDeleteAttempts)

	capErr := project.Remove(context.TODO())
	a.EqualError(capErr, capMsg)

	err := project.HandleWait(context.TODO())
	a.ErrorIs(err, capErr)
	a.False(errors.As(err, &wait))

	// Once the project is gone, HandleWait returns nil so libnuke marks the item finished.
	a.EqualError(project.Remove(context.TODO()), capMsg)
	a.Nil(project.HandleWait(context.TODO()))
}
